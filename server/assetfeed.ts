import type {IncomingMessage,ServerResponse} from 'node:http';
import {localPublicRequest} from './public-market.ts';

/** Local route behind the AssetFeed studies. The key stays in this process.
 * API reference: https://assetfeed.com/market-data/api?utm_source=github&utm_medium=pr&utm_campaign=integrations&utm_content=open-tradingview */
const PATH='/api/assetfeed/daily',API='https://api.assetfeed.com/api/v2/';
// The windows the API accepts from 7 days up.
const HOUR=3_600_000,HOLD=600_000,DAYS=7,WINDOWS=[7,14,30,90,180,365];

export interface AssetFeedDay {date:string;mentions:number|null;sentiment:number|null}
export interface AssetFeedDaily {name:string;days:AssetFeedDay[]}
export interface AssetFeedOptions {apiKey:string|undefined;days?:string;request?:typeof fetch;now?:()=>number}

class Failure extends Error {
  status:number;
  constructor(status:number,message:string){super(message);this.status=status;}
}
const value=(input:unknown)=>typeof input==='number'&&Number.isFinite(input)?input:null;

export function createAssetFeedHandler({apiKey,days:setting,request=fetch,now=Date.now}:AssetFeedOptions){
  const cache=new Map<string,{until:number;result:Promise<AssetFeedDaily>}>();
  const window=WINDOWS.includes(Number(setting))?Number(setting):DAYS;
  // A refused key or a spent limit answers the same for every coin, so hold that answer.
  let refused:{until:number;failure:Failure}|undefined;

  function refusal(status:number):Failure|undefined{
    if(status===401)return new Failure(502,'AssetFeed rejected the API key (HTTP 401). Check ASSETFEED_API_KEY.');
    if(status===403)return new Failure(502,window>DAYS
      ?`AssetFeed did not allow ${window} days with this key (HTTP 403). Lower ASSETFEED_DAYS.`
      :'AssetFeed refused the request (HTTP 403). Check ASSETFEED_API_KEY.');
    if(status===429)return new Failure(502,'AssetFeed request limit reached (HTTP 429).');
  }

  async function get(endpoint:string,query:Record<string,string>):Promise<any>{
    const response=await request(`${API}${endpoint}?${new URLSearchParams(query)}`,
      {headers:{Authorization:`Bearer ${apiKey}`},signal:AbortSignal.timeout(12_000)});
    const failure=refusal(response.status);
    if(failure){refused={until:now()+HOLD,failure};throw failure;}
    if(!response.ok)throw new Failure(502,`AssetFeed request failed (HTTP ${response.status}).`);
    const body=await response.json() as {success?:boolean;data?:unknown};
    if(!body.success||!body.data)throw new Failure(502,'AssetFeed returned no data.');
    return body.data;
  }

  async function load(symbol:string):Promise<AssetFeedDaily>{
    // The lookup is fuzzy: check that it answers with this ticker before reading the charts.
    const coin=await get('get_crypto_details',{identifier:symbol});
    if(String(coin.symbol).toUpperCase()!==symbol)throw new Failure(404,`AssetFeed has no coin for ${symbol}.`);
    const series=async(kind:'mentions'|'index')=>{
      const data=await get('get_chart_data',{class:'crypto',identifier:symbol,kind,days:String(window)});
      return new Map<string,number|null>((data.series as {date:string;value:unknown}[]).map(row=>[row.date,value(row.value)]));
    };
    const [mentions,index]=await Promise.allSettled([series('mentions'),series('index')]);
    if(mentions.status==='rejected'&&index.status==='rejected')throw mentions.reason;
    const counts=mentions.status==='fulfilled'?mentions.value:new Map<string,number|null>();
    const mood=index.status==='fulfilled'?index.value:new Map<string,number|null>();
    const days=[...new Set([...counts.keys(),...mood.keys()])].sort()
      .map(date=>({date,mentions:counts.get(date)??null,sentiment:mood.get(date)??null}));
    return {name:String(coin.name??symbol),days};
  }

  /** One answer per coin per hour: the values are daily, and every call counts against the key. */
  function daily(symbol:string):Promise<AssetFeedDaily>{
    const hit=cache.get(symbol);
    if(hit&&now()<hit.until)return hit.result;
    if(refused&&now()<refused.until)return Promise.reject(refused.failure);
    const result=load(symbol);
    cache.set(symbol,{until:now()+HOUR,result});
    result.catch(()=>cache.delete(symbol));
    return result;
  }

  return async(req:IncomingMessage,res:ServerResponse,next:()=>void):Promise<void>=>{
    const url=new URL(req.url??'/','http://localhost');
    if(url.pathname!==PATH){next();return;}
    const send=(status:number,body:unknown)=>{
      res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
      res.end(JSON.stringify(body));
    };
    if(!localPublicRequest(req))return send(403,{error:'Local requests only.'});
    const symbol=url.searchParams.get('symbol')??'';
    if(req.method!=='GET'||!/^[A-Z0-9]{1,20}$/.test(symbol))return send(400,{error:'Invalid request.'});
    if(!apiKey)return send(503,{error:'Set ASSETFEED_API_KEY and restart the local server.'});
    try{send(200,await daily(symbol));}
    catch(error){
      send(error instanceof Failure?error.status:502,{error:error instanceof Failure?error.message:'AssetFeed request failed.'});
    }
  };
}
