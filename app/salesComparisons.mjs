import {saleIdentity} from './salesWorkbookImport.mjs';

const parse=value=>/^\d{4}-\d{2}-\d{2}$/.test(value||'')?new Date(value+'T00:00:00Z'):null;
const iso=date=>date.toISOString().slice(0,10);
const monthShift=(value,delta)=>{const d=parse(value);if(!d)return '';const day=d.getUTCDate(),target=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+delta,1));target.setUTCDate(Math.min(day,new Date(Date.UTC(target.getUTCFullYear(),target.getUTCMonth()+1,0)).getUTCDate()));return iso(target);};
export function comparisonRanges(periods,mode,startDay,endDay){
 if(!periods?.length)return null;
 const first=periods[0],last=periods[periods.length-1],start=mode==='dias'?startDay:first+'-01',end=mode==='dias'?endDay:iso(new Date(Date.UTC(+last.slice(0,4),+last.slice(5,7),0)));
 const a=parse(start),b=parse(end);if(!a||!b||a>b)return null;
 let previousStart,previousEnd;
 if(mode==='dias'){const days=Math.round((b-a)/86400000)+1;previousEnd=iso(new Date(a.getTime()-86400000));previousStart=iso(new Date(a.getTime()-days*86400000));}
 else {previousStart=monthShift(start,-periods.length);const p=parse(previousStart);previousEnd=iso(new Date(a.getTime()-86400000));if(!p)return null;}
 return {current:{start,end},previous:{start:previousStart,end:previousEnd},year:{start:monthShift(start,-12),end:monthShift(end,-12)}};
}
export const inComparisonRange=(date,range)=>!!range&&String(date||'').slice(0,10)>=range.start&&String(date||'').slice(0,10)<=range.end;
export function compareSalesMix(current=[],previous=[],year=[]){
 const key=row=>saleIdentity(row.brand)+'|'+saleIdentity(row.unit||row.model);
 const groups=new Map();
 for(const [rows,field] of [[current,'current'],[previous,'previous'],[year,'year']])for(const row of rows){const k=key(row);if(!groups.has(k))groups.set(k,{key:k,brand:String(row.brand||'Sin marca').trim(),unit:String(row.unit||row.model||'Sin unidad').trim(),current:0,previous:0,year:0});groups.get(k)[field]++;}
 return [...groups.values()].map(row=>({...row,change:row.previous?(row.current-row.previous)/row.previous*100:null,yearChange:row.year?(row.current-row.year)/row.year*100:null,mix:current.length?row.current/current.length*100:0,previousMix:previous.length?row.previous/previous.length*100:null})).sort((a,b)=>Math.max(b.current,b.previous,b.year)-Math.max(a.current,a.previous,a.year)||a.unit.localeCompare(b.unit,'es'));
}
