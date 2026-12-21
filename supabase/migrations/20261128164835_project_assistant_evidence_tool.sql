ALTER TABLE public.research_assistant_runs
  ADD COLUMN experiment_id uuid,
  ADD COLUMN tool_receipt jsonb CHECK (
    tool_receipt IS NULL OR
      (experiment_id IS NOT NULL AND jsonb_typeof(tool_receipt)='object' AND octet_length(tool_receipt::text)<=5000)
  );
GRANT SELECT (experiment_id, tool_receipt), INSERT (experiment_id)
  ON public.research_assistant_runs TO authenticated;

ALTER POLICY research_assistant_runs_create ON public.research_assistant_runs
  WITH CHECK (
    owner_id=(SELECT auth.uid()) AND EXISTS (
      SELECT 1 FROM public.research_workspaces w
      WHERE w.id=workspace_id AND w.owner_id=(SELECT auth.uid())
    ) AND (experiment_id IS NULL OR EXISTS (
      SELECT 1 FROM public.research_experiments e
      WHERE e.id=experiment_id AND e.workspace_id=research_assistant_runs.workspace_id
        AND e.owner_id=(SELECT auth.uid())
    ))
  );

-- Replace internal signatures so the user-reviewed tool scope is part of the claim.
DROP FUNCTION public.claim_research_assistant_run(uuid,uuid,integer);
DROP FUNCTION public.finish_research_assistant_run(uuid,uuid,uuid,text,text);
CREATE FUNCTION public.claim_research_assistant_run(p_id uuid,p_owner uuid,p_version integer,p_tool_consent boolean DEFAULT false)
RETURNS TABLE (workspace_id uuid,goal text,evidence text,lease_token uuid,experiment_id uuid)
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 UPDATE public.research_assistant_runs r
 SET state='running', version=r.version+1, attempts=r.attempts+1, lease_token=gen_random_uuid(),
     lease_expires_at=clock_timestamp()+interval '120 seconds', updated_at=clock_timestamp()
 WHERE r.id=p_id AND r.owner_id=p_owner AND r.version=p_version AND r.attempts<2
   AND (r.experiment_id IS NULL OR p_tool_consent IS TRUE) AND (
   r.state IN ('awaiting_approval','failed') OR (r.state='running' AND r.lease_expires_at<=clock_timestamp()))
 RETURNING r.workspace_id,r.goal,r.evidence,r.lease_token,r.experiment_id;
$$;
REVOKE ALL ON FUNCTION public.claim_research_assistant_run(uuid,uuid,integer,boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_research_assistant_run(uuid,uuid,integer,boolean) TO service_role;

CREATE FUNCTION public.finish_research_assistant_run(p_id uuid,p_owner uuid,p_lease uuid,p_draft text,p_result_status text,p_tool_receipt jsonb DEFAULT NULL)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 WITH changed AS (
   UPDATE public.research_assistant_runs r
   SET state=CASE WHEN p_draft IS NULL THEN 'failed' ELSE 'succeeded' END, version=r.version+1,
       lease_token=NULL, lease_expires_at=NULL, draft=p_draft, result_status=p_result_status,
       tool_receipt=p_tool_receipt, updated_at=clock_timestamp()
   WHERE r.id=p_id AND r.owner_id=p_owner AND r.state='running' AND r.lease_token=p_lease
     AND r.lease_expires_at>clock_timestamp()
     AND (
       (r.experiment_id IS NULL AND p_tool_receipt IS NULL) OR
       (p_tool_receipt->>'tool'='saved_backtest_evidence_v1'
        AND p_tool_receipt->>'experiment_id'=r.experiment_id::text
        AND p_tool_receipt->>'status' IN ('verified_metadata','unavailable','invalid_metadata')
        AND (p_tool_receipt->>'status'<>'verified_metadata' OR
          (p_tool_receipt->>'receipt_sha256' ~ '^[a-f0-9]{64}$' AND jsonb_typeof(p_tool_receipt->'evidence')='object')))
     )
     AND (p_draft IS NULL OR r.experiment_id IS NULL OR p_tool_receipt->>'status'='verified_metadata')
     AND ((p_draft IS NULL AND p_result_status IS NULL) OR
       (length(btrim(p_draft)) BETWEEN 1 AND 20000 AND p_result_status IN ('complete','partial')))
   RETURNING r.id
 )
 SELECT EXISTS(SELECT 1 FROM changed);
$$;
REVOKE ALL ON FUNCTION public.finish_research_assistant_run(uuid,uuid,uuid,text,text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finish_research_assistant_run(uuid,uuid,uuid,text,text,jsonb) TO service_role;
