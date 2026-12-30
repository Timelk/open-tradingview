import {describe,expect,it,vi} from 'vitest';
import {AssetFeedData,coinFromMarket} from '../src/lib/assetfeed/data';
import {IndicatorRegistry,registerBuiltins} from '../src/lib/indicators/registry';
import {IndicatorRuntime} from '../src/lib/indicators/runtime';
import {ChartController} from '../src/lib/chart/controller';
import {isLoneValue} from '../src/lib/render/lone-value';
import type {ColumnView} from '../src/lib/core/types';

const DAY=86_400_000,TODAY=Date.parse('2026-03-10T00:00:00Z');
// Invented numbers: 7 days ending the day before yesterday, one quiet day with no sentiment.
const DAYS=Array.from({length:7},(_,i)=>({date:new Date(TODAY-(8-i)*DAY).toISOString().slice(0,10),mentions:100+i,sentiment:i===3||i===6?null:40+i}));
const MARKET={source:'binance',symbol:'BTCUSDT',interval:'1d'};
const ok=()=>new Response(JSON.stringify({name:'Bitcoin',days:DAYS}),{status:200});

const candles=(times:number[],intervalMs=DAY):ColumnView=>({length:times.length,intervalMs,col:()=>Float64Array.from(times)});
const tenDays=Array.from({length:10},(_,i)=>TODAY-(9-i)*DAY); // ends today
const registry=()=>{const reg=new IndicatorRegistry();registerBuiltins(reg);return reg;};
function run(id:string,data:string,cols=candles(tenDays)){
  const runtime=new IndicatorRuntime(registry());
  runtime.set([{id,params:{assetfeedData:data},timeframe:'chart',baseIntervalMs:cols.intervalMs}],true);
  return runtime.compute(cols,0)[0];
}
async function loaded(response:()=>Response=ok){
  const changed=vi.fn(),request=vi.fn(async(_url:string|URL|Request)=>response()),data=new AssetFeedData(changed,request);
  data.param(MARKET);
  await vi.waitFor(()=>expect(changed).toHaveBeenCalled());
  return {data,request,changed};
}

describe('AssetFeed studies',()=>{
  it('are two separate panes in the study library',()=>{
    const reg=registry();
    expect(reg.get('assetfeed-mentions')).toMatchObject({name:'AssetFeed Mentions',target:'sub',source:'custom'});
    expect(reg.get('assetfeed-sentiment')).toMatchObject({name:'AssetFeed Sentiment',target:'sub',source:'custom'});
  });

  it('draws one mentions bar per day and leaves days without data empty',async()=>{
    const {data}=await loaded(),line=run('assetfeed-mentions',data.param(MARKET));
    expect(line.plot).toBe('hist');
    expect(line.name).toBe('Mentions · Bitcoin');
    expect([...line.values]).toEqual([NaN,100,101,102,103,104,105,106,NaN,NaN]);
    expect(line.dataWarning).toBeUndefined();
  });

  it('keeps a null sentiment day empty instead of zero, in the middle and at the latest day',async()=>{
    const {data}=await loaded(),line=run('assetfeed-sentiment',data.param(MARKET));
    expect(line.plot).toBe('line');
    expect([...line.values]).toEqual([NaN,40,41,42,NaN,44,45,NaN,NaN,NaN]);
  });

  it('marks a day with a value between two empty days, which a line alone would not draw',async()=>{
    const {data}=await loaded(),line=run('assetfeed-sentiment',data.param(MARKET));
    expect(line.dotLoneValues).toBe(true);
    expect(isLoneValue(Float64Array.of(NaN,50,NaN),1)).toBe(true);
    expect(isLoneValue(Float64Array.of(50),0)).toBe(true);
    expect(isLoneValue(Float64Array.of(50,60,NaN),0)).toBe(false);
    expect(isLoneValue(Float64Array.of(50,60,NaN),1)).toBe(false);
    expect(isLoneValue(Float64Array.of(NaN,NaN),0)).toBe(false);
  });

  it('asks the local route once per coin and only on daily crypto charts',async()=>{
    const {data,request}=await loaded();
    data.param(MARKET);data.param({...MARKET,source:'okx'});
    expect(request.mock.calls.map(([url])=>url)).toEqual(['/api/assetfeed/daily?symbol=BTC']);
    for(const market of [{...MARKET,interval:'1h'},{...MARKET,source:'cn-a',symbol:'600519.SH'},{...MARKET,source:'mock'}]){
      const line=run('assetfeed-mentions',data.param(market));
      expect([...line.values].every(Number.isNaN)).toBe(true);
      expect(line.dataWarning).toBeTruthy();
    }
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('shows why there is no data',async()=>{
    const {data}=await loaded(()=>new Response(JSON.stringify({error:'Set ASSETFEED_API_KEY and restart the local server.'}),{status:503}));
    expect(run('assetfeed-mentions',data.param(MARKET)).dataWarning).toBe('Set ASSETFEED_API_KEY and restart the local server.');
  });

  it('does not place days on candles that do not open at UTC midnight',async()=>{
    const {data}=await loaded(),line=run('assetfeed-mentions',data.param(MARKET),candles(tenDays.map(t=>t+DAY/3)));
    expect([...line.values].every(Number.isNaN)).toBe(true);
  });

  it('reads Binance, OKX and Coinbase symbols as coin tickers',()=>{
    expect(coinFromMarket('binance','ETHUSDT')).toBe('ETH');
    expect(coinFromMarket('binance','1000PEPEUSDT')).toBe('PEPE');
    expect(coinFromMarket('coinbase','SOL-USD')).toBe('SOL');
    expect(coinFromMarket('cn-a','600519.SH')).toBeUndefined();
  });

  it('reach the calculation worker through the chart controller',async()=>{
    const {data}=await loaded(),reg=registry();
    const controller=Object.assign(Object.create(ChartController.prototype),{registry:reg,assetFeed:data,state:{...MARKET},
      reqs:[{id:'assetfeed-mentions',instanceId:'a',params:{},timeframe:'chart'},{id:'ma',instanceId:'b',params:{period:20},timeframe:'chart'}]});
    const [mentions,ma]=controller.workerRequests();
    expect(run('assetfeed-mentions',mentions.params.assetfeedData as string).values[1]).toBe(100);
    expect(ma.params).toEqual({period:20});
  });
});
