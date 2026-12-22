export const inventoryKey=value=>String(value??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-zA-Z0-9]+/g,' ').trim().toUpperCase();
const CHIHUAHUA=new Set(['JUVENTUD','UNIVERSIDAD','ESTADIO SUR','DELICIAS','CUAUHTEMOC','PARRAL','CAMARGO','MANITOBA','JIMENEZ','OJINAGA']);
const ZACATECAS=new Set(['ZACATECAS','FRESNILLO']);
const OWNERS={JUVENTUD:'Juventud','JUVE FRONTER':'Juventud',UNIVERSIDAD:'Universidad','UNIV FRONTER':'Universidad','ESTADIO SUR':'Estadio Sur','ORTIZ MENA':'Estadio Sur','OME FRONTERA':'Estadio Sur',MANITOBA:'Manitoba','PAR FRONTERA':'Parral',CAMARGO:'Camargo',CUAUHTEMOC:'Cuauhtémoc','CUAU FRONTER':'Cuauhtémoc',PARRAL:'Parral',DELICIAS:'Delicias','DEL FRONTERA':'Delicias',JIMENEZ:'Jiménez',OJINAGA:'Ojinaga',ZACATECAS:'Zacatecas',FRESNILLO:'Fresnillo'};
export function inventoryPoolForBranch(branch){const name=inventoryKey(branch);return CHIHUAHUA.has(name)?'CHIHUAHUA':ZACATECAS.has(name)?'ZACATECAS':'';}
export function inventoryOwnerInfo(value){const branch=OWNERS[inventoryKey(value)];return branch?{branch,pool:inventoryPoolForBranch(branch)}:null;}
export function validToroInventoryOwnership(row){if(row?.inventoryOrigin!=='TORO_RAW')return !row?.stockPool;const owner=inventoryOwnerInfo(row.sourceOwner);return Boolean(owner&&owner.pool===row.stockPool&&inventoryKey(owner.branch)===inventoryKey(row.branch)&&/^[A-HJ-NPR-Z0-9]{17}$/.test(inventoryKey(row.unitId))&&Number(row.quantity)===1&&String(row.model||'').trim());}
export function toroVehicleModel(description){
 const name=inventoryKey(description);if(!name)return '';
 if(/^AVEO\b/.test(name)){const nb=/\b4\s*(?:P(?:TAS?)?|PUERTAS?)\b/.test(name),hb=/\b5\s*(?:P(?:TAS?)?|PUERTAS?)\b|\bHATCHBACK\b|\bHB\b/.test(name);return nb&&!hb?'AVEO NB':hb&&!nb?'AVEO HB':'';}
 if(/^CAPTIVA\b/.test(name))return /^CAPTIVA\s+PHEV\b/.test(name)?'CAPTIVA PHEV':'CAPTIVA';
 return name.split(' ')[0]||'';
}
export function inventoryRowAllowed(row,branchNames){
 const names=(branchNames||[]).map(inventoryKey).filter(Boolean),pool=String(row?.stockPool||'');
 if(pool)return ['CHIHUAHUA','ZACATECAS'].includes(pool)&&names.some(name=>inventoryPoolForBranch(name)===pool);
 const branch=inventoryKey(row?.branch);return branch==='TODAS LAS SUCURSALES'?names.length>0:names.includes(branch);
}
export function sameInventoryVersion(actual,expected){if(actual==null||actual==='')return expected==null||expected==='';if(expected==null||expected==='')return false;const a=Date.parse(actual),b=Date.parse(expected);return Number.isFinite(a)&&Number.isFinite(b)&&a===b;}
export function mergeScopedInventory(current,incoming,branchNames){
 const allowed=row=>inventoryRowAllowed(row,branchNames),records=Array.isArray(current?.records)?current.records:[],openingRecords=Array.isArray(current?.openingRecords)?current.openingRecords:[];
 if([...incoming.records,...incoming.openingRecords].some(row=>!allowed(row)))throw new Error('El inventario contiene unidades fuera de tu zona autorizada');
 const hiddenIds=new Set([...records,...openingRecords].filter(row=>!allowed(row)).map(row=>String(row.id)));
 if([...incoming.records,...incoming.openingRecords].some(row=>hiddenIds.has(String(row.id))))throw new Error('No puedes modificar registros fuera de tu zona');
 return {...current,...incoming,records:[...records.filter(row=>!allowed(row)),...incoming.records],openingRecords:[...openingRecords.filter(row=>!allowed(row)),...incoming.openingRecords]};
}
export function inventoryDuplicateSharedVins(records=[]){
 const seen=new Map(),duplicates=new Set();for(const row of records){const vin=String(row?.unitId||'').toUpperCase().replace(/[^A-Z0-9]/g,'');if(!/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)||!row?.period)continue;const key=`${row.period}|${vin}`,previous=seen.get(key);if(previous&&(previous.stockPool||row.stockPool))duplicates.add(key);else if(!previous)seen.set(key,row);}return duplicates.size;
}
export function inventoryMatchesBranchSelection(row,selection){
 if(!selection?.length)return true;
 const pool=String(row?.stockPool||'');if(pool)return ['CHIHUAHUA','ZACATECAS'].includes(pool)&&selection.some(name=>inventoryPoolForBranch(name)===pool);
 return inventoryKey(row?.branch)==='TODAS LAS SUCURSALES'||selection.some(name=>inventoryKey(name)===inventoryKey(row?.branch));
}
export function latestToroInventory(records=[],branches=[],flags={},today=''){
 const pools=[...new Set(branches.map(inventoryPoolForBranch).filter(Boolean))],candidates=records.filter(row=>row.inventoryOrigin==='TORO_RAW'&&pools.includes(row.stockPool)&&/^\d{4}-\d{2}$/.test(row.period)&&Number.isFinite(Date.parse(row.observedAt||'')));
 const snapshots=pools.map(pool=>{const items=candidates.filter(row=>row.stockPool===pool).sort((a,b)=>Date.parse(b.observedAt)-Date.parse(a.observedAt));return items.length?{pool,period:items[0].period,observedAt:items[0].observedAt}:null;});
 const missing=pools.filter((_,index)=>!snapshots[index]),available=snapshots.filter(Boolean);
 const included=candidates.filter(row=>available.some(cut=>cut.pool===row.stockPool&&cut.period===row.period));
 const movements=inventoryMovementVins([],[],flags,'',today),seen=new Set(),rows=[];
 for(const row of included.sort((a,b)=>Date.parse(b.observedAt)-Date.parse(a.observedAt))){const vin=String(row.unitId||'').toUpperCase().replace(/[^A-Z0-9]/g,'');if(!vin||seen.has(vin))continue;seen.add(vin);if(!movements.deliveredVins.has(vin))rows.push(row);}
 return {rows,snapshots:available,missing,movementsComplete:flags?.complete===true};
}
export function matchingToroStockModel(unit,stockNames=[]){
 const name=inventoryKey(unit),names=new Set(stockNames.map(inventoryKey));if(names.has(name))return name;
 const first=name.split(' ')[0];if(!first||first==='AVEO'||first==='CAPTIVA')return '';
 return names.has(first)?first:'';
}
export function inventoryMovementVins(deliveries=[],sales=[],flags={},period='',today=''){
 const [year,month]=String(period).split('-').map(Number),end=year&&month?`${year}-${String(month).padStart(2,'0')}-${String(new Date(year,month,0).getDate()).padStart(2,'0')}`:today,cutoff=end&&today?(end<today?end:today):end||today;
 const vinKey=value=>String(value||'').toUpperCase().replace(/[^A-Z0-9]/g,''),valid=value=>/^[A-HJ-NPR-Z0-9]{17}$/.test(value),delivered=new Set(),sold=new Set();
 for(const row of [...deliveries,...(flags?.deliveries||[])]){if(inventoryKey(row.status)==='CANCELADA')continue;const vin=vinKey(row.vin),date=String(row.actualDate||'').slice(0,10);if(valid(vin)&&(date?date<=cutoff:inventoryKey(row.status)==='ENTREGADA'&&period===today.slice(0,7)))delivered.add(vin);}
 for(const row of [...sales,...(flags?.sales||[])]){const vin=vinKey(row.vin),date=String(row.date||'').slice(0,10);if(valid(vin)&&inventoryKey(row.status)!=='CANCELADA'&&date&&date<=cutoff)sold.add(vin);}
 return {deliveredVins:delivered,soldVins:sold,cutoff};
}
export function selectInventoryMovementFlags(records=[],deliveries=[],sales=[]){
 const vinKey=value=>String(value||'').toUpperCase().replace(/[^A-Z0-9]/g,''),vins=new Set(records.map(row=>vinKey(row.unitId)).filter(vin=>/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)));
 return {deliveries:deliveries.filter(row=>vins.has(vinKey(row.vin))).map(row=>({vin:row.vin,actualDate:row.actualDate||'',status:row.status||''})),sales:sales.filter(row=>vins.has(vinKey(row.vin))).map(row=>({vin:row.vin,date:row.date||'',status:row.status||''}))};
}
export function isToroInventorySheet(headers){const keys=(headers||[]).map(inventoryKey);return ['PERTENECE A','SERIE','MODELO','DIAS INVENTARIO'].every(key=>keys.includes(key));}
export function prepareToroReplacement(existing,incoming,period){
 if(!Array.isArray(incoming)||!incoming.length)throw new Error('El archivo no contiene unidades para actualizar.');
 const vins=new Set();for(const row of incoming){const vin=inventoryKey(row.unitId);if(row.period!==period||!validToroInventoryOwnership(row)||!/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)||vins.has(vin))throw new Error('Hay unidades repetidas o con periodo, VIN o propietario inválidos. No se guardó ningún cambio.');vins.add(vin);}
 const pools=new Set(incoming.map(row=>row.stockPool)),current=Array.isArray(existing)?existing:[],replaced=current.filter(row=>row.period===period&&row.inventoryOrigin==='TORO_RAW'&&pools.has(row.stockPool)),untouched=current.filter(row=>!(row.period===period&&row.inventoryOrigin==='TORO_RAW'&&pools.has(row.stockPool)));
 const conflicts=untouched.filter(row=>row.period===period&&vins.has(inventoryKey(row.unitId)));if(conflicts.length)throw new Error(`Hay ${conflicts.length} VIN que ya existen en otro registro del mismo periodo. Revisa esos registros antes de importar; no se guardó ningún cambio.`);
 const previousVins=new Set(replaced.map(row=>inventoryKey(row.unitId))),removed=replaced.filter(row=>!vins.has(inventoryKey(row.unitId))).length,added=incoming.filter(row=>!previousVins.has(inventoryKey(row.unitId))).length;
 return {records:[...untouched,...incoming],replaced:replaced.length,removed,added,pools:[...pools]};
}
export function toroOpeningAfterImport(existing,incoming,period,observationDate,capturedAt){
 const opening=Array.isArray(existing)?[...existing]:[];if(observationDate!==`${period}-01`)return opening;
 const frozen=new Set(opening.filter(row=>row.period===period&&row.inventoryOrigin==='TORO_RAW').map(row=>row.stockPool));
 for(const row of incoming)if(!frozen.has(row.stockPool))opening.push({...row,id:`opening-${row.id}`,snapshotDate:observationDate,openingCapturedAt:capturedAt});
 return opening;
}
export function parseToroInventory(XLSX,book,{period,fileName,allowedBranches,now=new Date()}={}){
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(period||'')))throw new Error('Selecciona un periodo válido antes de importar.');
 const rows=[],unrecognized=new Set(),skipped=[],seen=new Set(),stamp=now.toISOString(),file=(fileName||'inventario.xls');let found=false;
 for(const sheetName of book.SheetNames){const sheet=book.Sheets[sheetName],grid=XLSX.utils.sheet_to_json(sheet,{header:1,raw:true,defval:'',blankrows:true}),head=grid[0]||[];if(!isToroInventorySheet(head))continue;found=true;const col=name=>head.findIndex(cell=>inventoryKey(cell)===inventoryKey(name));const at=(row,name)=>row[col(name)]??'';
  for(let i=1;i<grid.length;i++){const r=grid[i]||[],vin=String(at(r,'Serie')||'').trim().toUpperCase();if(!vin){const filled=r.map((v,n)=>({v,n})).filter(x=>x.v!==''&&x.v!=null);if(!filled.length||filled.length===2&&inventoryKey(r[1]).startsWith('VEHICULO')||filled.length===1&&[4,5].includes(filled[0].n)&&/^\d+$/.test(String(filled[0].v).trim()))continue;skipped.push(i+1);continue;}
   const description=String(at(r,'Modelo')||'').trim(),owner=String(at(r,'Pertenece a:')||'').trim(),info=inventoryOwnerInfo(owner),model=toroVehicleModel(description),days=Number(at(r,'Dias Inventario'));
   if(!info){unrecognized.add(owner||'(vacío)');continue;}if(!/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)||!description||!model||!Number.isFinite(days)||days<0)throw new Error(`Revisa el VIN, modelo o antigüedad en la fila ${i+1} de «${sheetName}». No se guardó ningún cambio.`);
   if(seen.has(vin))throw new Error(`Hay un VIN repetido en «${sheetName}»; revisa el archivo antes de importar.`);seen.add(vin);
   const rawFields=head.map((name,c)=>[String(name||`Columna ${c+1}`),c+1,r[c] instanceof Date?r[c].toISOString():r[c]??'']).filter(item=>item[2]!==''&&item[2]!=null);
   const entry={id:`toro-${period}-${vin.toLowerCase()}`,period,branch:info.branch,stockPool:info.pool,inventoryOrigin:'TORO_RAW',sourceOwner:owner,sourceFile:file,sourceSheet:sheetName,sourceRow:i+1,observedAt:stamp,brand:'CHEVROLET',model,modelDescription:description,unitId:vin,quantity:1,days:Math.round(days),unitClass:String(at(r,'Clase')||'').trim(),modelYear:String(at(r,'Año Modelo')||'').trim(),inventoryNumber:String(at(r,'Inventario')||'').trim(),version:String(at(r,'Version')||'').trim(),color:String(at(r,'Color')||'').trim(),location:String(at(r,'Ubicacion')||'').trim(),daysSeparated:Number(at(r,'Dias Separado'))||0,saleProbability:String(at(r,'Prob. Venta')||'').trim(),sourceFields:rawFields,updatedAt:stamp};
   if(allowedBranches&&!inventoryRowAllowed(entry,allowedBranches))throw new Error('El archivo incluye inventario de una zona fuera del alcance de tu usuario. Solicita a un administrador que realice la importación completa.');rows.push(entry);
  }
 }
 if(!found)throw new Error('El archivo no contiene el formato de inventario TORO esperado.');if(unrecognized.size)throw new Error(`Hay propietarios sin zona definida: ${[...unrecognized].join(', ')}. No se guardó ningún cambio.`);if(skipped.length)throw new Error(`Hay filas no reconocidas sin VIN: ${skipped.slice(0,10).join(', ')}. No se guardó ningún cambio.`);if(!rows.length)throw new Error('No se encontraron unidades válidas.');return rows;
}
