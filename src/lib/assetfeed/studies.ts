import type {ColumnView,DerivedSeries,IndicatorDef,ParamValues} from '../core/types';
import type {AssetFeedParam} from './data';

/** Two panes, because mention counts and a 0-100 index cannot share one scale.
 * Data: AssetFeed (https://assetfeed.com/market-data/api?utm_source=github&utm_medium=pr&utm_campaign=integrations&utm_content=open-tradingview). */
const STUDIES=[
  {id:'assetfeed-mentions',name:'AssetFeed Mentions',label:'Mentions',field:1,plot:'hist',color:'#81b2dc',
    title:'Daily mentions of the coin (AssetFeed)',
    description:'How many times the coin was mentioned in public posts per UTC day. Daily crypto charts only; needs ASSETFEED_API_KEY.'},
  {id:'assetfeed-sentiment',name:'AssetFeed Sentiment',label:'Sentiment',field:2,plot:'line',color:'#e8b10c',
    title:'Daily sentiment index of the coin (AssetFeed)',
    description:'Tone of public posts per UTC day, from 0 (very bearish) to 100 (very bullish). Days with too few posts stay empty. Daily crypto charts only; needs ASSETFEED_API_KEY.'},
] as const;

function series(study:typeof STUDIES[number],cols:ColumnView,params:ParamValues):DerivedSeries[]{
  const data:AssetFeedParam=typeof params.assetfeedData==='string'?JSON.parse(params.assetfeedData):{};
  const byDay=new Map((data.days??[]).map(row=>[row[0],row[study.field]]));
  const times=cols.col('time'),values=new Float64Array(cols.length);
  // Exact match on the candle open time: a day is never spread or carried over.
  for(let i=0;i<cols.length;i++)values[i]=byDay.get(times[i])??NaN;
  return [{name:data.coin?`${study.label} · ${data.coin}`:study.label,values,color:study.color,pane:'sub',plot:study.plot,dataWarning:data.notice,dotLoneValues:study.plot==='line'}];
}

export function assetFeedStudies():IndicatorDef[]{
  return STUDIES.map<IndicatorDef>(study=>({
    id:study.id,name:study.name,title:study.title,description:study.description,
    kind:'indicator',source:'custom',target:'sub',tags:['AssetFeed','mentions','sentiment','posts'],inputs:[],
    calc:(ctx,params)=>series(study,ctx.cols,params),
  }));
}
