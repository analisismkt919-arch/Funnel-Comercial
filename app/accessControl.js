export const ACCESS_LEVELS=[
  {key:'none',label:'Sin acceso',help:'No puede abrir esta sección.'},
  {key:'analysis',label:'Análisis',help:'Consulta indicadores, históricos y resultados.'},
  {key:'capture',label:'Captura',help:'Registra y actualiza información operativa.'},
  {key:'full',label:'Control total',help:'Consulta, captura y administra la sección.'},
];

export const ACCESS_MODULES=[
  {key:'direccion',label:'Dirección general',icon:'dashboard',view:'direccion',submodules:[
    {key:'general',label:'Tablero de dirección general'},
  ]},
  {key:'funnel',label:'Funnel comercial',icon:'funnel',submodules:[
    {key:'dashboard',label:'Resumen ejecutivo',view:'dashboard'},
    {key:'comparativos',label:'Pulso comercial',view:'comparativos'},
    {key:'comparativo_mtd',label:'Comparativo MTD',view:'comparativo_mtd'},
    {key:'afluencia_piso',label:'Afluencia de piso',view:'afluencia_piso'},
    {key:'funnel_requerido',label:'Funnel requerido',view:'funnel_requerido'},
    {key:'history',label:'Histórico',view:'history'},
    {key:'metas',label:'Metas',view:'metas'},
    {key:'resumen',label:'Informe con IA',view:'resumen'},
  ]},
  {key:'operacion',label:'Operación comercial',icon:'operation',submodules:[
    {key:'checkin',label:'Check In de prospectos',view:'checkin'},
    {key:'capture',label:'Captura consolidada',view:'capture'},
  ]},
  {key:'bdc',label:'BDC',icon:'bdc',view:'bdc',submodules:[
    {key:'resumen',label:'Resumen ejecutivo'},
    {key:'gestionleads',label:'Gestión de leads'},
    {key:'citas',label:'Citas agendadas'},
    {key:'seguimiento',label:'Seguimiento'},
    {key:'capturaapv',label:'Captura consolidada'},
    {key:'equipos',label:'Equipos'},
    {key:'campanas',label:'Campañas'},
    {key:'telemarketing',label:'Telemarketing'},
    {key:'posventa',label:'BDC Posventa'},
  ]},
  {key:'citas',label:'Citas APV',icon:'calendar',view:'citas',submodules:[
    {key:'calendar',label:'Calendario y agenda'},
    {key:'tracking',label:'Confirmación de asistencia'},
    {key:'analysis',label:'Análisis de citas'},
    {key:'public_link',label:'Administración del enlace'},
  ]},
  {key:'fi',label:'Resultados',icon:'results',view:'fi',submodules:[
    {key:'demos',label:'Demostraciones / pruebas de manejo'},
    {key:'tomas',label:'Tomas'},
    {key:'avaluos',label:'Avalúos'},
    {key:'seguros',label:'Seguros'},
    {key:'entregas',label:'Entregas'},
    {key:'especiales',label:'Proyectos especiales'},
  ]},
  {key:'finanzas',label:'F&I',icon:'results',view:'finanzas',submodules:[
    {key:'solicitudes',label:'Solicitudes'},
    {key:'compras',label:'Compras'},
    {key:'accesorios',label:'Accesorios'},
    {key:'gap',label:'GAP'},
    {key:'garantias',label:'Garantías'},
    {key:'onstar_leasing',label:'OnStar & Leasing'},
    {key:'mantenimientos',label:'Mantenimientos integrados'},
  ]},
  {key:'trazabilidad',label:'Trazabilidad',icon:'traceability',view:'trazabilidad',submodules:[
    {key:'general',label:'Trazabilidad integral'},
  ]},
  {key:'ventas',label:'Ventas',icon:'sales',view:'ventas',submodules:[
    {key:'capture',label:'Captura'},
    {key:'tracking',label:'Seguimiento'},
    {key:'analysis',label:'Análisis'},
    {key:'unit_analysis',label:'Análisis por unidad'},
  ]},
  {key:'inventarios',label:'Inventarios',icon:'inventory',view:'inventarios',submodules:[
    {key:'general',label:'Inventario y análisis'},
  ]},
  {key:'marketing',label:'Marketing',icon:'marketing',view:'marketing',submodules:[
    {key:'planning',label:'Planeación por modelo'},
    {key:'prospecting',label:'Prospección'},
    {key:'strategies',label:'Estrategias'},
    {key:'events',label:'Medición de eventos'},
    {key:'databases',label:'Seguimiento de bases de datos'},
    {key:'masivos',label:'Masivos'},
    {key:'campaigns',label:'Campañas propias'},
    {key:'competition',label:'Competencia'},
  ]},
  {key:'industria',label:'Industria',icon:'industry',view:'industria',submodules:[
    {key:'general',label:'Indicadores de industria'},
  ]},
  {key:'geointeligencia',label:'Geointeligencia',icon:'geo',view:'geointeligencia',submodules:[
    {key:'general',label:'Análisis geográfico'},
  ]},
  {key:'catalogos',label:'Catálogos',icon:'catalog',view:'catalogos',adminOnly:true,submodules:[
    {key:'sucursales',label:'Sucursales'},
    {key:'comercial',label:'Estructura comercial'},
    {key:'bdc',label:'Equipo BDC'},
  ]},
  {key:'admin',label:'Usuarios',icon:'users',view:'admin',adminOnly:true,submodules:[
    {key:'usuarios',label:'Gestión de usuarios'},
  ]},
];

export const normalizeAccessLevel=value=>ACCESS_LEVELS.some(level=>level.key===value)?value:'none';
export const levelCanAnalyze=level=>['analysis','full'].includes(normalizeAccessLevel(level));
export const levelCanCapture=level=>['capture','full'].includes(normalizeAccessLevel(level));
export const levelIsFull=level=>normalizeAccessLevel(level)==='full';

export function moduleDefinition(key){return ACCESS_MODULES.find(module=>module.key===key)||null;}
export function moduleForView(view){return ACCESS_MODULES.find(module=>module.view===view||module.submodules?.some(submodule=>submodule.view===view))||null;}

export function accessLevelFor(session,moduleKey,submoduleKey=null){
  if(session?.role==='admin')return'full';
  const module=moduleDefinition(moduleKey);
  if(!module)return'none';
  const matrix=session?.moduleAccess;
  if(matrix&&typeof matrix==='object'){
    const entry=matrix[moduleKey];
    // Los perfiles anteriores conservan únicamente su permiso de Solicitudes.
    // Una configuración explícita de F&I prevalece sobre el permiso anterior.
    if(moduleKey==='finanzas'&&submoduleKey==='solicitudes'&&!entry){
      const legacy=matrix.fi;
      if(legacy?.submodules&&Object.prototype.hasOwnProperty.call(legacy.submodules,'solicitudes'))return normalizeAccessLevel(legacy.submodules.solicitudes);
      if(legacy?.level&&legacy.level!=='mixed')return normalizeAccessLevel(legacy.level);
    }
    if(submoduleKey&&entry?.submodules&&Object.prototype.hasOwnProperty.call(entry.submodules,submoduleKey))return normalizeAccessLevel(entry.submodules[submoduleKey]);
    // Compatibilidad con perfiles creados antes de que Histórico y Metas
    // se trasladaran de Operación comercial a Funnel comercial.
    if(moduleKey==='funnel'&&['history','metas'].includes(submoduleKey)){
      const legacy=session?.moduleAccess?.operacion?.submodules?.[submoduleKey];
      if(legacy)return normalizeAccessLevel(legacy);
    }
    if(entry?.level&&entry.level!=='mixed')return normalizeAccessLevel(entry.level);
    // Un perfil con permisos mixtos no hereda automáticamente submódulos
    // creados después. El administrador debe habilitarlos explícitamente.
    if(submoduleKey)return'none';
    if(module.submodules?.length){
      const levels=module.submodules.map(submodule=>normalizeAccessLevel(entry?.submodules?.[submodule.key]));
      if(levels.includes('full'))return'full';
      if(levels.includes('capture'))return'capture';
      if(levels.includes('analysis'))return'analysis';
    }
    return'none';
  }
  const view=submoduleKey?module.submodules?.find(submodule=>submodule.key===submoduleKey)?.view:module.view;
  const legacyViews=session?.customViews||[];
  const allowed=!legacyViews.length||legacyViews.includes(view||module.view);
  if(!allowed)return'none';
  return session?.customCanCapture?'full':'analysis';
}

export function allowedViewsFromMatrix(session){
  if(!session?.moduleAccess||typeof session.moduleAccess!=='object')return null;
  const views=[];
  for(const module of ACCESS_MODULES){
    if(module.adminOnly&&session.role!=='admin')continue;
    if(module.view){
      const hasAccess=module.submodules?.some(submodule=>accessLevelFor(session,module.key,submodule.key)!=='none')||accessLevelFor(session,module.key)!=='none';
      if(hasAccess)views.push(module.view);
    }
    for(const submodule of module.submodules||[]){
      if(submodule.view&&accessLevelFor(session,module.key,submodule.key)!=='none')views.push(submodule.view);
    }
  }
  return[...new Set(views)];
}

export function matrixHasCapture(matrix={}){
  return Object.values(matrix||{}).some(entry=>levelCanCapture(entry?.level)||Object.values(entry?.submodules||{}).some(levelCanCapture));
}
