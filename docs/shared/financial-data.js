(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CommonFinancialData = api;
})(globalThis, function () {
  'use strict';
  const treasuryRates = 'https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v2/accounting/od/avg_interest_rates?fields=record_date,security_desc,avg_interest_rate_amt&filter=security_desc:eq:Treasury%20Bills&sort=-record_date&page%5Bsize%5D=72';
  const weatherYear = new Date().getUTCFullYear();
  const weatherStart = weatherYear - 10;
  const weatherSeries = 'noaa:cag:110:tavg';
  const weatherUrl = 'https://www.ncei.noaa.gov/access/monitoring/climate-at-a-glance/national/time-series/110/tavg/1/0/'+weatherStart+'-'+weatherYear+'.json';
  const constructionSeries = 'bls:CES2000000001';
  const catalog = Object.freeze([
    { id:'treasury:bills', title:'Treasury bill average interest rate', provider:'U.S. Treasury Fiscal Data',
      unit:'percent', frequency:'monthly', coverage:'Latest 72 published record dates', url:treasuryRates,
      terms:'https://fiscaldata.treasury.gov/api-documentation/' },
    { id:'bls:CUUR0000SA0', title:'U.S. CPI-U, all items, unadjusted', provider:'Bureau of Labor Statistics',
      unit:'index (1982–84 = 100)', frequency:'monthly', coverage:'Latest public API window',
      url:'https://api.bls.gov/publicAPI/v2/timeseries/data/CUUR0000SA0', terms:'https://www.bls.gov/bls/linksite.htm' },
    { id:'worldbank:USA:FP.CPI.TOTL.ZG', title:'U.S. annual consumer price inflation', provider:'World Bank',
      unit:'percent', frequency:'annual', coverage:'Annual records from 1960. Endpoint includes missing years.',
      url:'https://api.worldbank.org/v2/country/USA/indicator/FP.CPI.TOTL.ZG?format=json&per_page=100',
      terms:'https://data.worldbank.org/indicator/FP.CPI.TOTL.ZG' },
    { id:'bls:CES0000000001', title:'U.S. total nonfarm employment, seasonally adjusted', provider:'Bureau of Labor Statistics',
      unit:'thousands of jobs', frequency:'monthly', coverage:'Latest public API window',
      url:'https://api.bls.gov/publicAPI/v2/timeseries/data/CES0000000001', terms:'https://www.bls.gov/bls/linksite.htm' },
    { id:constructionSeries, title:'U.S. construction payroll employment, seasonally adjusted', provider:'Bureau of Labor Statistics',
      unit:'thousands of jobs', frequency:'monthly', coverage:'Latest public API window',
      url:'https://api.bls.gov/publicAPI/v2/timeseries/data/CES2000000001', terms:'https://www.bls.gov/bls/linksite.htm',
      limitations:'National industry payroll estimates may be preliminary or revised. Employment excludes self-employed workers and does not measure permits or construction output.' },
    { id:weatherSeries, title:'Contiguous U.S. monthly average temperature', provider:'NOAA National Centers for Environmental Information',
      unit:'degrees Fahrenheit', frequency:'monthly', coverage:'Calendar years '+weatherStart+'–'+weatherYear+' as released',
      url:weatherUrl, terms:'https://www.noaa.gov/disclaimer',
      limitations:'National monthly averages obscure regional extremes, population exposure and daily degree-days. Publication and revision vintages are unavailable in this response.' },
  ].map(Object.freeze));
  const byId = new Map(catalog.map(series => [series.id, series]));

  function validDate(date) {
    return typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) &&
      Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0,10) === date;
  }

  function row(date, raw) {
    if (!validDate(date)) throw Error('The provider returned an invalid observation date.');
    if (raw !== null && (!(typeof raw === 'number' ||
        typeof raw === 'string' && /^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(raw)) || !Number.isFinite(Number(raw)))) {
      throw Error('The provider returned an invalid observation value.');
    }
    return {observationDate:date, value:raw === null ? null : String(raw), availableAt:null};
  }

  function blsMonthly(id, payload) {
    const series = payload?.Results?.series;
    if (payload?.status !== 'REQUEST_SUCCEEDED' || series?.length !== 1 ||
        series[0]?.seriesID !== id || !Array.isArray(series[0].data) ||
        !series[0].data.length || series[0].data.length > 60) throw Error('Unexpected BLS series.');
    return series[0].data.filter(item => item.period !== 'M13').map(item => {
      if (!/^\d{4}$/.test(item.year) || !/^M(0[1-9]|1[0-2])$/.test(item.period)) throw Error('Unexpected BLS period.');
      return row(item.year+'-'+item.period.slice(1)+'-01',item.value==='-'?null:item.value);
    });
  }

  function noaaTemperature(payload) {
    if (payload?.description?.title !== 'Contiguous U.S. Average Temperature' ||
        payload.description.units !== 'Degrees Fahrenheit' || !payload.data ||
        typeof payload.data !== 'object' || Array.isArray(payload.data)) {
      throw Error('Unexpected NOAA temperature series.');
    }
    const months = Object.entries(payload.data);
    if (!months.length || months.length > 132) throw Error('Unexpected NOAA coverage window.');
    return months.map(([month, observation]) => {
      const year = Number(month.slice(0,4));
      if (!/^\d{4}(0[1-9]|1[0-2])$/.test(month) || year<weatherStart || year>weatherYear) {
        throw Error('Unexpected NOAA observation month.');
      }
      const value = observation?.value;
      if (value!==null && (!Number.isFinite(value) || value<-100 || value>150)) {
        throw Error('Unexpected NOAA temperature value.');
      }
      return row(month.slice(0,4)+'-'+month.slice(4)+'-01',value);
    });
  }

  const adapters = new Map([
    ['treasury:bills', payload => {
      if (!Array.isArray(payload?.data) || !payload.data.length || payload.data.length > 72)
        throw Error('Unexpected Treasury coverage window.');
      return payload.data.map(item => {
        if (item?.security_desc !== 'Treasury Bills' || typeof item.avg_interest_rate_amt !== 'string' ||
            !/^-?\d{1,4}(?:\.\d{1,12})?$/.test(item.avg_interest_rate_amt)) throw Error('Unexpected Treasury series.');
        return row(item.record_date,item.avg_interest_rate_amt);
      });
    }],
    ['bls:CUUR0000SA0', payload => blsMonthly('CUUR0000SA0',payload)],
    ['worldbank:USA:FP.CPI.TOTL.ZG', payload => {
      const [page, rows] = Array.isArray(payload) ? payload : [];
      if (Number(page?.pages) !== 1 || Number(page?.page) !== 1 || !Array.isArray(rows) ||
          Number(page.total) !== rows.length || !rows.length || rows.length > 200) throw Error('Unexpected World Bank page.');
      return rows.map(item => {
        if (item?.indicator?.id !== 'FP.CPI.TOTL.ZG' || item.countryiso3code !== 'USA' || !/^\d{4}$/.test(item.date))
          throw Error('Unexpected World Bank series.');
        return row(item.date+'-01-01',item.value);
      });
    }],
    ['bls:CES0000000001', payload => blsMonthly('CES0000000001',payload)],
    [constructionSeries, payload => blsMonthly('CES2000000001',payload)],
    [weatherSeries, noaaTemperature]
  ]);

  function normalize(id, payload, {from='', through='', retrievedAt=new Date().toISOString()}={}) {
    const descriptor = byId.get(id);
    if (!descriptor) throw Error('Choose a catalog series.');
    if (from && !validDate(from) || through && !validDate(through) || from && through && from>through)
      throw Error('Use a valid ascending observation window.');
    const records = adapters.get(id)(payload);
    if (new Set(records.map(item=>item.observationDate)).size !== records.length) throw Error('Provider returned duplicate observation dates.');
    const observations = records.filter(item=>(!from||item.observationDate>=from)&&(!through||item.observationDate<=through))
      .sort((a,b)=>a.observationDate.localeCompare(b.observationDate));
    if (!observations.length) throw Error('No observations in this window.');
    const numeric = observations.filter(item=>item.value!==null);
    if (!numeric.length) throw Error('No numeric observations in this window.');
    const source='Observation Date,Value,Series\n'+numeric.map(item=>[item.observationDate,item.value,id].join(',')).join('\n')+'\n';
    return {name:descriptor.title,source,observations,provenance:{...descriptor,retrievedAt,
      first:observations[0].observationDate,last:observations.at(-1).observationDate,missing:observations.length-numeric.length}};
  }

  async function readJson(url, fetchSource) {
    const response = await fetchSource(url,{credentials:'omit',redirect:'error',signal:AbortSignal.timeout(8000)});
    if (!response.ok) throw Error(response.status===429 ? 'Provider limit reached. Try again later.' : 'Public data source is unavailable.');
    const reader=response.body?.getReader();
    if (!reader) throw Error('Provider response is unreadable.');
    const decoder=new TextDecoder('utf-8',{fatal:true});
    let size=0, content='';
    try {
      for (;;) {
        const chunk=await reader.read();
        if (chunk.done) break;
        size+=chunk.value.byteLength;
        if (size>512*1024) throw Error('Provider response exceeded the data limit.');
        content+=decoder.decode(chunk.value,{stream:true});
      }
      return JSON.parse(content+decoder.decode());
    } finally {
      await reader.cancel().catch(()=>{});
      reader.releaseLock();
    }
  }

  function client(fetchSource=fetch, clock=Date.now) {
    const cached=new Map(), pending=new Map();
    async function load(id, {refresh=false, ...window}={}) {
      const provider=byId.get(id);
      if (!provider) throw Error('Choose a catalog series.');
      const previous=cached.get(id);
      if (!pending.has(id) && (refresh || !previous || clock()-previous.time>=300_000)) {
        pending.set(id,(async()=>{
          const body=await readJson(provider.url,fetchSource);
          const time=clock();
          normalize(id,body,{retrievedAt:new Date(time).toISOString()});
          const entry={body,time};
          cached.set(id,entry);
          return entry;
        })().finally(()=>pending.delete(id)));
      }
      const entry=await (pending.get(id)||previous);
      return normalize(id,entry.body,{...window,retrievedAt:new Date(entry.time).toISOString()});
    }
    return {load};
  }

  return {catalog,treasuryRates,normalize,client};
});
