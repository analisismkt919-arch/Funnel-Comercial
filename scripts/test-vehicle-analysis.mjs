import assert from 'node:assert/strict';
import {summarizeVehicleSales,saleUnitKey,matchesAnalysisUnit,findCatalogVehicle} from '../app/vehicleAnalysisStats.mjs';

const rows=[
 {date:'2026-01-12',brand:'CHEVROLET',unit:'Onix',classification:'AUTO',saleType:'CONTADO',operationZone:'NORMAL',total:'300,000',salesperson:'Asesor A',manager:'Gerente A',modelYear:2026,color:'Azul'},
 {date:'2026-01-15',brand:'CHEVROLET',unit:'Onix',classification:'COEMRCIAL',saleType:'FLOTILLAS',operationZone:'FRONTERA',total:400000,salesperson:'Asesor B',manager:'Gerente A',modelYear:2025,color:'Blanco'},
 {date:'2026-03-10',brand:'GMC',unit:'Sierra',classification:'PICK UP',saleType:'',total:'',salesperson:'',manager:'',color:''},
 {date:'',brand:'',unit:'',classification:'',total:0}
];
const result=summarizeVehicleSales(rows,row=>row.unit==='Onix'?'Autos':row.unit==='Sierra'?'Pick up':'Sin clasificar');
assert.deepEqual(result.monthly,[{name:'2026-01',ventas:2},{name:'2026-03',ventas:1}]);
assert.equal(result.unitCount,2);assert.equal(result.averageTicket,350000);assert.equal(result.amountCount,2);assert.equal(result.categorized,3);
assert.equal(result.category.find(row=>row.name==='Autos').count,2);assert.equal(result.category.find(row=>row.name==='Sin clasificar').count,1);
assert.equal(result.classification.find(row=>row.name==='COMERCIAL').count,1);assert.equal(result.zone.find(row=>row.name==='Sin información').count,2);
assert.equal(result.category.reduce((sum,row)=>sum+row.count,0),rows.length);
const empty=summarizeVehicleSales([]);assert.equal(empty.averageTicket,null);assert.equal(empty.unitCount,0);assert.deepEqual(empty.monthly,[]);
assert.equal(saleUnitKey({brand:' Chevrolet ',unit:'ÓNIX'}),'CHEVROLET|ONIX');
assert.equal(matchesAnalysisUnit(rows[0],'CHEVROLET|ONIX','analysis'),true);
assert.equal(matchesAnalysisUnit({...rows[0],brand:'GMC'},'CHEVROLET|ONIX','analysis'),false);
assert.equal(matchesAnalysisUnit(rows[2],'CHEVROLET|ONIX','unit_analysis'),true);
assert.equal(matchesAnalysisUnit(rows[2],'ALL','analysis'),true);
const vehicles=[{brand:'CHEVROLET',name:'ONIX'},{brand:'GMC',name:'SIERRA'}];
assert.equal(findCatalogVehicle(vehicles,{brand:'Chevrolet',unit:'Onix'})?.name,'ONIX');
assert.equal(findCatalogVehicle(vehicles,{brand:'GMC',unit:'Onix'}),null);
assert.equal(findCatalogVehicle(vehicles,{brand:'',unit:'Onix'})?.name,'ONIX');
console.log('Estadísticas por unidad: pruebas correctas.');
