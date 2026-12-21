"""Verify crossed DM inserts cannot commit out of delivery order on disposable localhost PostgreSQL."""
from concurrent.futures import ThreadPoolExecutor
from os import environ
from queue import Queue
from time import monotonic, sleep
from uuid import uuid4

import psycopg


def connect(*, autocommit=False):
    return psycopg.connect(
        dbname="common_ci", host="127.0.0.1", hostaddr="127.0.0.1",
        port=environ.get("PGPORT", "5432"), connect_timeout=5,
        autocommit=autocommit, options="-c statement_timeout=10000",
    )


def authorize(db, actor):
    db.execute("set role authenticated")
    db.execute("select set_config('request.jwt.claim.sub', %s, false)", (str(actor),))


def send(db, sender, recipient, body):
    return db.execute("""
        insert into public.direct_messages(sender_id,recipient_id,body)
        values(%s,%s,%s) returning id,delivery_order
    """, (sender, recipient, body)).fetchone()


def main():
    sender, recipient, circle = uuid4(), uuid4(), uuid4()
    with connect(autocommit=True) as admin:
        admin.execute("grant usage on schema public, auth to authenticated")
        admin.execute("grant select, insert on public.direct_messages to authenticated")
        with admin.cursor() as cursor:
            cursor.executemany("insert into auth.users(id,email) values(%s,%s)", [
                (sender, f"{sender}@example.test"), (recipient, f"{recipient}@example.test"),
            ])
        admin.execute("update public.profiles set allow_direct_messages=true where id in (%s,%s)", (sender, recipient))
        admin.execute("""
            insert into public.communities(id,slug,name,category,visibility,created_by)
            values(%s,%s,'Direct order fixture','markets','private',%s)
        """, (circle, f"dm-order-{circle.hex}", sender))
        admin.execute("insert into public.memberships(community_id,user_id) values(%s,%s)", (circle, recipient))
        waiting = Queue()

        def crossed_send():
            with connect() as other:
                authorize(other, recipient)
                waiting.put(other.info.backend_pid)
                return send(other, recipient, sender, "Second ordered fixture")

        with ThreadPoolExecutor(max_workers=1) as pool, connect() as first:
            authorize(first, sender)
            first_id, first_order = send(first, sender, recipient, "First ordered fixture")
            crossed = pool.submit(crossed_send)
            pid = waiting.get(timeout=5)
            deadline = monotonic() + 4
            while monotonic() < deadline:
                lock = admin.execute(
                    "select wait_event from pg_stat_activity where pid=%s", (pid,)
                ).fetchone()
                if lock and lock[0] == "advisory":
                    break
                sleep(.025)
            else:
                raise AssertionError("Crossed send did not wait for the pair's delivery lock")
            first.commit()
            second_id, second_order = crossed.result(timeout=5)
        assert second_order > first_order

        with connect() as viewer:
            authorize(viewer, sender)
            batch = viewer.execute(
                "select public.direct_conversation_v1(%s,%s,%s,1)", (recipient, str(first_order), [first_id])
            ).fetchone()[0]
            assert [row["id"] for row in batch["items"]] == [str(second_id)]
            assert batch["retained_ids"] == [str(first_id)]
    print("PASS crossed sends serialize delivery and incremental reads seek past the committed first message")


if __name__ == "__main__":
    main()
