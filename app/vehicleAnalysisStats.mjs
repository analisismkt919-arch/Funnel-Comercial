import {getSaleZone,normalizeSaleClassification,saleIdentity} from './salesWorkbookImport.mjs';
export const saleUnitKey=row=>`${saleIdentity(row?.brand)}|${saleIdentity(row?.unit)}`;
export const matchesAnalysisUnit=(row,unit,tab)=>tab!=='analysis'||unit==='ALL'||saleUnitKey(row)===unit;
export function findCatalogVehicle(vehicles,row){
 const name=saleIdentity(row?.unit),brand=saleIdentity(row?.brand);if(!name)return null;
 const matches=(vehicles||[]).filter(item=>saleIdentity(item.name)===name),exact=matches.filter(item=>saleIdentity(item.brand)===brand);
 return exact.length===1?exact[0]:!brand&&matches.length===1?matches[0]:null;
}

const counts=(rows,read)=>[...rows.reduce((map,row)=>{const name=String(read(row)||'Sin información').trim()||'Sin información';map.set(name,(map.get(name)||0)+1);return map;},new Map())].map(([name,count])=>({name,count})).sort((a,b)=>b.count-a.count||a.name.localeCompare(b.name,'es'));
const amount=value=>{if(value===null||value===undefined||String(value).trim()==='')return null;const n=Number(String(value).replace(/[$,\s]/g,''));return Number.isFinite(n)&&n>0?n:null;};

// Las filas ya están filtradas y excluyen cancelaciones según el módulo de Ventas.
export function summarizeVehicleSales(rows=[],categoryOf=()=>null){
 const category=counts(rows,row=>categoryOf(row)||'Sin clasificar');
 const monthly=new Map();for(const row of rows){const date=String(row.date||'').slice(0,10);if(!/^\d{4}-(0[1-9]|1[0-2])-\d{2}$/.test(date))continue;const parsed=new Date(`${date}T00:00:00Z`);if(Number.isNaN(parsed.getTime())||parsed.toISOString().slice(0,10)!==date)continue;const key=date.slice(0,7);monthly.set(key,(monthly.get(key)||0)+1);}
 const amounts=rows.map(row=>amount(row.total)).filter(value=>value!==null);
 const knownUnits=new Set(rows.filter(row=>String(row.unit||'').trim()).map(row=>`${saleIdentity(row.brand)}|${saleIdentity(row.unit)}`));
 return {
  category,monthly:[...monthly].sort(([a],[b])=>a.localeCompare(b)).map(([name,ventas])=>({name,ventas})),dated:[...monthly.values()].reduce((sum,n)=>sum+n,0),
  classification:counts(rows,row=>normalizeSaleClassification(row.classification)),
  saleType:counts(rows,row=>row.saleType),modelYear:counts(rows,row=>row.modelYear),color:counts(rows,row=>row.color),
  advisor:counts(rows,row=>row.salesperson),manager:counts(rows,row=>row.manager),zone:counts(rows,row=>getSaleZone(row)),
  averageTicket:amounts.length?amounts.reduce((sum,n)=>sum+n,0)/amounts.length:null,amountCount:amounts.length,
  unitCount:knownUnits.size,categorized:rows.filter(row=>Boolean(categoryOf(row))&&categoryOf(row)!=='Sin clasificar').length
 };
}
