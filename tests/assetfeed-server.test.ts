import {describe,expect,it,vi} from 'vitest';
import {createAssetFeedHandler} from '../server/assetfeed';

// Invented numbers. The window is 7 days, ending the day before yesterday.
const DATES=['2026-03-02','2026-03-03','2026-03-04','2026-03-05','2026-03-06','2026-03-07','2026-03-08'];
const reply=(data:unknown,status=200)=>new Response(JSON.stringify(status===200?{success:true,data,meta:null}:data),{status});
const chart=(values:(number|null)[])=>({series:DATES.map((date,i)=>({date,value:values[i]}))});
const MENTIONS=[10,20,30,40,50,60,70],INDEX=[50,55,null,61,62,63,null];

function api(overrides:Partial<Record<'details'|'mentions'|'index',()=>Response>>={}){
  return vi.fn(async(input:string|URL|Request,_init?:RequestInit)=>{
    const url=new URL(String(input));
    if(url.pathname.endsWith('/get_crypto_details'))return overrides.details?.()??reply({symbol:'BTC',name:'Bitcoin'});
    return url.searchParams.get('kind')==='mentions'?overrides.mentions?.()??reply(chart(MENTIONS)):overrides.index?.()??reply(chart(INDEX));
  });
}
async function call(handler:ReturnType<typeof createAssetFeedHandler>,url:string,remoteAddress='127.0.0.1'){
  let status=0,body='',passed=false;
  await handler({url,method:'GET',headers:{host:'127.0.0.1:5173'},socket:{remoteAddress}} as never,
    {writeHead(code:number){status=code;return this;},end(text:string){body=text;}} as never,()=>{passed=true;});
  return {status,body:body?JSON.parse(body):undefined,passed};
}
const PATH='/api/assetfeed/daily?symbol=BTC';

describe('AssetFeed local route',()=>{
  it('asks for seven days, sends the key as a header and keeps null days null',async()=>{
    const request=api(),result=await call(createAssetFeedHandler({apiKey:'test-key',request}),PATH);
    expect(result.status).toBe(200);
    expect(result.body.name).toBe('Bitcoin');
    expect(result.body.days).toHaveLength(7);
    expect(result.body.days[0]).toEqual({date:'2026-03-02',mentions:10,sentiment:50});
    expect(result.body.days[6]).toEqual({date:'2026-03-08',mentions:70,sentiment:null});
    const urls=request.mock.calls.map(([url])=>String(url));
    expect(urls).toEqual([
      'https://api.assetfeed.com/api/v2/get_crypto_details?identifier=BTC',
      'https://api.assetfeed.com/api/v2/get_chart_data?class=crypto&identifier=BTC&kind=mentions&days=7',
      'https://api.assetfeed.com/api/v2/get_chart_data?class=crypto&identifier=BTC&kind=index&days=7',
    ]);
    expect(request.mock.calls[0][1]?.headers).toEqual({Authorization:'Bearer test-key'});
    expect(JSON.stringify(result.body)).not.toContain('test-key');
  });

  it('reuses one answer for an hour, including concurrent requests',async()=>{
    let now=0;const request=api(),handler=createAssetFeedHandler({apiKey:'k',request,now:()=>now});
    await Promise.all([call(handler,PATH),call(handler,PATH)]);
    now=3_599_000;await call(handler,PATH);
    expect(request).toHaveBeenCalledTimes(3);
    now=3_600_001;await call(handler,PATH);
    expect(request).toHaveBeenCalledTimes(6);
  });

  it('makes no request without a key',async()=>{
    const request=api(),result=await call(createAssetFeedHandler({apiKey:undefined,request}),PATH);
    expect(result.status).toBe(503);
    expect(result.body.error).toContain('ASSETFEED_API_KEY');
    expect(request).not.toHaveBeenCalled();
  });

  it('rejects other hosts, bad symbols and leaves other paths alone',async()=>{
    const request=api(),handler=createAssetFeedHandler({apiKey:'k',request});
    expect((await call(handler,PATH,'10.0.0.5')).status).toBe(403);
    expect((await call(handler,'/api/assetfeed/daily?symbol=btc%2F..')).status).toBe(400);
    expect((await call(handler,'/api/market')).passed).toBe(true);
    expect(request).not.toHaveBeenCalled();
  });

  it('does not attach another coin to the chart symbol',async()=>{
    const request=api({details:()=>reply({symbol:'WBTC',name:'Wrapped Bitcoin'})});
    const result=await call(createAssetFeedHandler({apiKey:'k',request}),PATH);
    expect(result.status).toBe(404);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('keeps the series that answered when the other is unavailable',async()=>{
    const request=api({index:()=>reply({success:false,error:{message:'no index for this asset'}},422)});
    const result=await call(createAssetFeedHandler({apiKey:'k',request}),PATH);
    expect(result.status).toBe(200);
    expect(result.body.days[0]).toEqual({date:'2026-03-02',mentions:10,sentiment:null});
  });

  it('asks for a longer window only when ASSETFEED_DAYS names one the API has',async()=>{
    for(const [days,asked] of [['30','30'],['10','7'],['1','7'],['',  '7']]){
      const request=api();await call(createAssetFeedHandler({apiKey:'k',days,request}),PATH);
      expect(String(request.mock.calls[1][0])).toContain(`&days=${asked}`);
    }
  });

  it('says which setting to change when the key is refused',async()=>{
    for(const [status,days,words] of [[401,undefined,'rejected the API key (HTTP 401). Check ASSETFEED_API_KEY'],
      [403,'90','did not allow 90 days with this key (HTTP 403). Lower ASSETFEED_DAYS'],
      [403,undefined,'refused the request (HTTP 403). Check ASSETFEED_API_KEY']] as const){
      const request=api({details:()=>reply({success:false},status)});
      const result=await call(createAssetFeedHandler({apiKey:'k',days,request}),PATH);
      expect(result.status).toBe(502);
      expect(result.body.error).toContain(words);
    }
  });

  it('reports a request limit and waits ten minutes before asking again',async()=>{
    let now=0;const request=api({details:()=>reply({success:false},429)}),handler=createAssetFeedHandler({apiKey:'k',request,now:()=>now});
    const result=await call(handler,PATH);
    expect(result.status).toBe(502);
    expect(result.body.error).toBe('AssetFeed request limit reached (HTTP 429).');
    expect((await call(handler,'/api/assetfeed/daily?symbol=ETH')).body.error).toContain('429');
    expect(request).toHaveBeenCalledTimes(1);
    now=600_001;await call(handler,PATH);
    expect(request).toHaveBeenCalledTimes(2);
  });
});
