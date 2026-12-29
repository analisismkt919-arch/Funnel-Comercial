export const BRAND_GROUPS=[
 {key:'CHEVROLET',label:'Toro (Chevrolet)',box:[28,17,115,80]},
 {key:'MG',label:'MG',box:[176,16,78,80]},
 {key:'JETOUR SOUEAST',label:'Jetour / Soueast',box:[300,17,147,80]},
 {key:'GAC',label:'GAC',box:[492,16,91,80]},
 {key:'CHS',label:'CHS (Buick, GMC y Cadillac)',box:[635,17,286,80]},
 {key:'SEMINUEVOS',label:'Seminuevos CR3',box:[931,16,108,80],businessType:true},
];
const key=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase().replace(/[^A-Z0-9]+/g,' ').trim();
export function canonicalBrand(value){const k=key(value);if(['TORO','CHEVROLET','CHEVROLET TORO'].includes(k))return 'CHEVROLET';if(['CHS','BUICK','GMC','CADILLAC'].includes(k))return 'CHS';if(['JETOUR','SOUEAST','JETOUR SOUEAST'].includes(k))return 'JETOUR SOUEAST';if(['SEMINUEVO','SEMINUEVOS','AUTOS CR3','SEMINUEVOS CR3'].includes(k))return 'SEMINUEVOS';return k;}
export function permittedBrandGroups(session,branches=[]){
 if(!session||session.role==='admin')return BRAND_GROUPS.map(item=>item.key);
 const rawBrands=Array.isArray(session.brands)?session.brands.filter(Boolean):[],allowedBranches=Array.isArray(session.branches)?session.branches.filter(Boolean):[],legacy=session.sucursal?key(session.sucursal):'';
 const scoped=branches.filter(row=>row?.active!==false&&(!allowedBranches.length||allowedBranches.some(name=>key(name)===key(row.name)))&&(!legacy||key(row.name)===legacy));
 const result=new Set(rawBrands.map(canonicalBrand).filter(Boolean));
 if(!rawBrands.length){if(allowedBranches.length||legacy)scoped.forEach(row=>result.add(canonicalBrand(row.brand)));else BRAND_GROUPS.forEach(item=>result.add(item.key));}
 if(scoped.some(row=>key(row.type)==='SEMINUEVOS'&&(!rawBrands.length||result.has(canonicalBrand(row.brand)))))result.add('SEMINUEVOS');
 return [...result];
}
export function visibleBrandGroups(session,selectedBrand='todas',businessType='',branches=[]){
 const allowed=new Set(permittedBrandGroups(session,branches)),selected=canonicalBrand(selectedBrand);
 const all=['','TODAS','TODOS','ALL'].includes(selected);
 if(key(businessType)==='SEMINUEVOS')return allowed.has('SEMINUEVOS')?['SEMINUEVOS']:[];
 return BRAND_GROUPS.filter(item=>allowed.has(item.key)&&(!item.businessType||!businessType||['TODOS','TODAS','ALL'].includes(key(businessType)))&&(all||item.key===selected)).map(item=>item.key);
}
