import assert from 'node:assert/strict';
import {mergeOperationalMetricsIntoFunnel,filterOperationalDayRange} from '../app/funnelOperationalSync.js';
const base={id:'captura-1',month:'2026-12',sucursal:'Juventud',vendor:'Piero Márquez',manager:'Luis',freshUp:7,calle:0};
const checkIn={records:[
  {id:'piso',branch:'Juventud',advisor:'PIERO MARQUEZ',source:'Piso',sourceDetail:'Fresh Up',visitAt:'2026-12-09'},
  {id:'calle',branch:'Juventud',advisor:'PIERO MARQUEZ',source:'Calle',visitAt:'2026-12-09'},
  {id:'otro',branch:'Universidad',advisor:'PIERO MARQUEZ',source:'Piso',sourceDetail:'Fresh Up',visitAt:'2026-12-09'},
  {id:'mes',branch:'Juventud',advisor:'PIERO MARQUEZ',source:'Piso',sourceDetail:'Fresh Up',visitAt:'2027-01-09'},
]};
const fi={demoDrives:[{id:'demo',branch:'Juventud',vendor:'PIERO MARQUEZ',date:'2026-12-09'}]};
const result=mergeOperationalMetricsIntoFunnel([base],checkIn,fi);
assert.deepEqual(result[0],base);
assert.equal(result.filter(row=>row.month==='2026-12'&&row.sucursal==='Juventud').reduce((n,row)=>n+row.freshUp,0),7);
assert.equal(result.filter(row=>row.month==='2026-12'&&row.sucursal==='Juventud').reduce((n,row)=>n+row.calle,0),0);
assert.equal(result.filter(row=>row.operationalSource==='demo').length,1);
assert.equal(result.filter(row=>row.operationalSource==='checkin').length,2);
assert.equal(filterOperationalDayRange(result,'2026-12-01','2026-12-31').some(row=>row.id==='captura-1'),false);
const bdc={id:'bdc-sync-test',month:'2026-12',sucursal:'Juventud',vendor:'Piero Marquez',freshUp:0};
assert.equal(mergeOperationalMetricsIntoFunnel([bdc],checkIn,{}).filter(row=>row.sucursal==='Juventud'&&row.month==='2026-12'&&row.freshUp===1).length,1);
const withDemo={...base,demos:4};
assert.equal(mergeOperationalMetricsIntoFunnel([withDemo],checkIn,fi).filter(row=>row.operationalSource==='demo').length,0);
assert.equal(mergeOperationalMetricsIntoFunnel([withDemo],checkIn,fi)[0].demos,4);
assert.equal(mergeOperationalMetricsIntoFunnel([base],checkIn,fi)[0].freshUp,7);
console.log('Prioridad de captura comercial: pruebas correctas.');
