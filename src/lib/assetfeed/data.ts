/** Page side of the AssetFeed studies. Calculations are synchronous and run in a
 * Worker, so loaded days travel to them as one string parameter of the request. */
const COIN_SOURCES=new Set(['binance','okx','coinbase']);
const DAY=86_400_000,FRESH=3_600_000,RETRY=60_000;

/** [UTC midnight, mentions, sentiment]; null is a day without a value. */
export type AssetFeedRow=[number,number|null,number|null];
export interface AssetFeedParam {coin?:string;days?:AssetFeedRow[];notice?:string}
export interface AssetFeedMarket {source:string;symbol:string;interval:string}

export function coinFromMarket(source:string,symbol:string):string|undefined {
  if(!COIN_SOURCES.has(source))return;
  // BTCUSDT, BTC-USD, 1000PEPEUSDT (a contract of 1000 coins) -> BTC, BTC, PEPE.
  return /^(?:1000000|1000)?([A-Z0-9]{2,20}?)[-/]?(?:USDT|USDC|USD)$/.exec(symbol)?.[1];
}

export class AssetFeedData {
  private entries=new Map<string,{until:number;value:string}>();
  private onChange:()=>void;
  private request:(url:string)=>Promise<Response>;
  private now:()=>number;
  constructor(onChange:()=>void,request:(url:string)=>Promise<Response>=url=>fetch(url),now:()=>number=Date.now){
    this.onChange=onChange;this.request=request;this.now=now;
  }

  /** Current state for this chart. Starts a load when nothing fresh is held. */
  param({source,symbol,interval}:AssetFeedMarket):string {
    const coin=coinFromMarket(source,symbol);
    if(!coin)return encode({notice:'AssetFeed studies cover crypto charts from Binance, OKX and Coinbase.'});
    if(interval!=='1d')return encode({notice:'Switch the chart to 1D to see AssetFeed daily data.'});
    const entry=this.entries.get(coin);
    if(entry&&this.now()<entry.until)return entry.value;
    const value=entry?.value??encode({notice:'Loading AssetFeed data.'});
    this.entries.set(coin,{until:Infinity,value});
    void this.load(coin);
    return value;
  }

  private async load(coin:string):Promise<void>{
    let value:string,lifetime=RETRY,reason='AssetFeed data is unavailable. It needs the local server (pnpm dev or pnpm preview).';
    try{
      const response=await this.request(`/api/assetfeed/daily?symbol=${coin}`);
      const body=await response.json() as {name?:string;days?:{date:string;mentions:number|null;sentiment:number|null}[];error?:string};
      if(!response.ok||!body.days){
        reason=body.error??`AssetFeed request failed (HTTP ${response.status}).`;
        throw new Error(reason);
      }
      const days=body.days.map(day=>[Date.parse(`${day.date}T00:00:00Z`),day.mentions,day.sentiment] as AssetFeedRow)
        .filter(([time])=>time%DAY===0);
      value=encode({coin:body.name,days,...(days.length?{}:{notice:'AssetFeed has no daily values for this coin yet.'})});
      lifetime=FRESH;
    }catch{
      value=encode({notice:reason});
    }
    this.entries.set(coin,{until:this.now()+lifetime,value});
    this.onChange();
  }
}
const encode=(param:AssetFeedParam)=>JSON.stringify(param);
