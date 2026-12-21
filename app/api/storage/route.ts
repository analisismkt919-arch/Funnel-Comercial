import { authenticatedProfile } from "@/lib/supabase";
import { createHash } from "node:crypto";
import { gzipSync, gunzipSync } from "node:zlib";
import { inventoryRowAllowed, validToroInventoryOwnership, sameInventoryVersion, mergeScopedInventory, selectInventoryMovementFlags, inventoryDuplicateSharedVins } from "../../inventoryToro.mjs";

const RECORDS_KEY = "funnel-kpi-v2-records";
const USERS_KEY = "funnel-kpi-users-v1";
const FI_KEY = "funnel-kpi-fi-v1";
const BDC_KEY = "funnel-kpi-bdc-v1";
const BDC_STAFF_KEY = "funnel-kpi-bdc-staff-v1";
const TELEMARKETING_KEY = `${BDC_KEY}::chunk::telemarketing`;
const POSVENTA_KEY = "funnel-kpi-bdc-posventa-v1";
const POSVENTA_DELIVERIES_KEY = "funnel-kpi-bdc-posventa-entregas";
const INVENTORY_KEY = "funnel-kpi-inventory-v1";
const MARKETING_KEY = "funnel-kpi-marketing-v1";
const SALES_KEY = "funnel-kpi-sales-v1";
const SALES_GZIP_PREFIX = "gzip-base64:";
function salesResponse(value: string, compressed: boolean, extra: Record<string,unknown> = {}) {
  if (!compressed) return Response.json({value,...extra});
  const encoded = SALES_GZIP_PREFIX + gzipSync(Buffer.from(value,"utf8")).toString("base64");
  if (encoded.length > 3_800_000) return Response.json({error:"La información supera el tamaño seguro de lectura; contacta al administrador."},{status:413});
  return Response.json({value:encoded,...extra});
}
const CHECKIN_KEY = "funnel-kpi-checkin-v1";
const GEO_KEY = "funnel-kpi-geointelligence-v1";
const INDUSTRY_KEY = "funnel-kpi-industry-v1";
const AMDA_KEY = "funnel-kpi-amda-v1";
const INDUSTRY_PRELIMINARY_KEY = "funnel-kpi-industry-preliminary-v1";
const CHUNKED_ROOT_KEYS = new Set([BDC_KEY, TELEMARKETING_KEY]);
const SECURITY_ALERTS_KEY = "security-alerts";
const RECORD_BACKUPS_KEY = "funnel-record-backups";
const RECORD_BACKUP_PREFIX = "funnel-record-backup::";
const RECORD_DAILY_BACKUP_PREFIX = "funnel-record-daily::";
const RECORD_DATA_BACKUP_PREFIX = "funnel-record-data::";
const ADMIN_KEYS = new Set([USERS_KEY, BDC_STAFF_KEY, "funnel-kpi-v2-targets", "funnel-kpi-period-locks-v1", "funnel-kpi-v2-branches", "funnel-kpi-vehicle-media-v1"]);
const CAPTURE_KEY_MODULE = new Map([[RECORDS_KEY,"operacion"],[CHECKIN_KEY,"operacion"],["funnel-kpi-v2-teams","catalogos"],[BDC_KEY,"bdc"],[FI_KEY,"fi"],[INVENTORY_KEY,"inventarios"],[MARKETING_KEY,"marketing"],[SALES_KEY,"ventas"],[GEO_KEY,"geointeligencia"],[INDUSTRY_KEY,"industria"],[AMDA_KEY,"industria"],[INDUSTRY_PRELIMINARY_KEY,"industria"]]);
const CAPTURE_KEYS = new Set(CAPTURE_KEY_MODULE.keys());
const permissionKey = (key: string) => key.startsWith(`${BDC_KEY}::chunk::`) ? BDC_KEY : key;

const isAdmin = (profile: any) => profile.role === "admin";
const canCapture = (profile: any) => isAdmin(profile) || profile.role === "capturista" || profile.role === "bdc_operador" || profile.role === "gerente_bdc" || profile.permissions?.canCapture === true;
const levelCanCapture = (level: any) => level === "capture" || level === "full";
const canCaptureModule = (profile: any, moduleKey: string) => {
  if (isAdmin(profile)) return true;
  const matrix = profile.permissions?.moduleAccess;
  if (!matrix || typeof matrix !== "object") return canCapture(profile);
  const entry = matrix[moduleKey];
  return levelCanCapture(entry?.level) || Object.values(entry?.submodules || {}).some(levelCanCapture);
};
const canUsePosventa = (profile:any,write=false) => {
  if (isAdmin(profile)) return true;
  const matrix=profile.permissions?.moduleAccess;
  if (!matrix || typeof matrix!=="object") return write?canCapture(profile):true;
  const entry=matrix.bdc, level=entry?.submodules && Object.prototype.hasOwnProperty.call(entry.submodules,"posventa") ? entry.submodules.posventa : entry?.level;
  return write ? levelCanCapture(level) : ["analysis","capture","full"].includes(level);
};
const requiresMfa = (profile: any) => isAdmin(profile) || canCapture(profile);
const mfaRequired = (auth: any) => requiresMfa(auth.profile) && auth.aal !== "aal2";
const owner = (profile: any, scope: string) => scope === "shared" ? null : profile.id;
const normalize = (value: any) => String(value || "").trim().toLocaleUpperCase("es-MX");
const strongPassword = (value: string) =>
  value.length >= 12 &&
  /[a-záéíóúñ]/i.test(value) &&
  /[A-ZÁÉÍÓÚÑ]/.test(value) &&
  /\d/.test(value) &&
  /[^A-Za-zÁÉÍÓÚáéíóúÑñ0-9]/.test(value);

function jsonValue(value: any) {
  if (typeof value !== "string") return value;
  try { return JSON.parse(value); } catch { return null; }
}

async function recordScope(admin: any, profile: any) {
  if (isAdmin(profile)) return { unrestricted: true, branches: new Set<string>(), queryBranches: [] as string[], manager: "" };
  const explicitBranchValues = [
    ...(Array.isArray(profile.branches) ? profile.branches : []),
    profile.branch
  ].map((value: any) => String(value || "").trim()).filter(Boolean);
  const explicitBranches = new Map(explicitBranchValues.map((value: string) => [normalize(value), value]));
  const allowedBrands = new Set(
    (Array.isArray(profile.brands) ? profile.brands : []).map(normalize).filter(Boolean)
  );
  let branchMap = new Map<string, string>(explicitBranches);

  if (allowedBrands.size) {
    const { data } = await admin.from("funnel_storage").select("value")
      .eq("storage_key", "funnel-kpi-v2-branches")
      .eq("scope", "shared")
      .is("owner_id", null)
      .maybeSingle();
    const catalog = jsonValue(data?.value);
    const catalogRows = Array.isArray(catalog) ? catalog : [];
    const brandBranches = new Map<string, string>(catalogRows
      .filter((branch: any) => branch?.active !== false && allowedBrands.has(normalize(branch?.brand)))
      .map((branch: any) => [normalize(branch?.name), String(branch?.name || "").trim()] as [string, string])
      .filter(([key]) => Boolean(key)));
    branchMap = branchMap.size
      ? new Map([...branchMap].filter(([branch]) => brandBranches.has(branch)))
      : brandBranches;
  }

  return {
    unrestricted: false,
    branches: new Set(branchMap.keys()),
    queryBranches: [...branchMap.values()],
    manager: normalize(profile.manager)
  };
}

function scopeAllows(scope: Awaited<ReturnType<typeof recordScope>>, branch: any, manager?: any) {
  if (scope.unrestricted) return true;
  if (!scope.branches.has(normalize(branch))) return false;
  return !scope.manager || manager == null || scope.manager === normalize(manager);
}

function validateRecordRows(rows: any[]) {
  if (rows.length > 1000) return "Cada lote puede contener como máximo 1,000 registros";
  for (const [index, row] of rows.entries()) {
    if (!row || typeof row !== "object" || Array.isArray(row)) return `La fila ${index + 1} no es un objeto válido`;
    const month = String(row.month || "").trim();
    const branch = String(row.sucursal || "").trim();
    const manager = String(row.manager || "").trim();
    const advisor = String(row.vendor || "").trim();
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return `La fila ${index + 1} tiene un periodo inválido`;
    if (!branch || branch.length > 120) return `La fila ${index + 1} tiene una sucursal inválida`;
    if (manager.length > 160 || advisor.length > 160) return `La fila ${index + 1} excede el tamaño permitido`;
  }
  return "";
}

function appUser(profile: any) {
  return {
    id: profile.id, username: profile.email, name: profile.name, role: profile.role,
    sucursal: profile.branch, branches: profile.branches || [], brands: profile.brands || [],
    manager: profile.manager, active: profile.active,
    customViews: profile.permissions?.views || [], customCanCapture: Boolean(profile.permissions?.canCapture),
    captureFields: profile.permissions?.captureFields || [], moduleAccess: profile.permissions?.moduleAccess || null
  };
}

async function audit(admin: any, userId: string, action: string, storageKey: string, detail: any = {}) {
  await admin.from("funnel_audit_log").insert({ user_id: userId, action, storage_key: storageKey, detail });
  const webhook = process.env.SECURITY_ALERT_WEBHOOK_URL;
  if (webhook && ["PERMANENT_DELETE", "RECORDS_CLEARED_FOR_REPLACE", "RECORDS_IMPORT_PARTIAL"].includes(action)) {
    try {
      await fetch(webhook, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          source: "Funnel Comercial",
          severity: action === "RECORDS_IMPORT_PARTIAL" ? "high" : "critical",
          action,
          storageKey,
          userId,
          detail,
          occurredAt: new Date().toISOString()
        }),
        signal: AbortSignal.timeout(3000)
      });
    } catch {
      // La alerta interna queda registrada aunque el canal externo no responda.
    }
  }
}

async function readAllRecordPayloads(admin: any) {
  const records: any[] = [];
  for (let page = 0; page < 1000; page++) {
    const from = page * 1000;
    const { data, error } = await admin.from("funnel_records").select("payload").range(from, from + 999);
    if (error) throw error;
    records.push(...(data || []).map((row: any) => row.payload));
    if ((data || []).length < 1000) break;
  }
  return records;
}

async function ensureRecordSnapshot(admin: any, userId: string, reason: string, force = false) {
  const { data: latest } = await admin.from("funnel_storage")
    .select("storage_key,updated_at")
    .like("storage_key", `${RECORD_BACKUP_PREFIX}%`)
    .eq("scope", "shared")
    .is("owner_id", null)
    .order("updated_at", { ascending: false })
    .limit(1);
  const latestAt = latest?.[0]?.updated_at ? new Date(latest[0].updated_at).getTime() : 0;
  // Una importación usa varios lotes consecutivos. Una sola fotografía antes
  // del primer lote protege el estado previo sin duplicar megabytes por lote.
  if (!force && latestAt && Date.now() - latestAt < 5 * 60 * 1000) return latest[0].storage_key;

  const records = await readAllRecordPayloads(admin);
  // Nunca sustituir una copia útil por una fotografía vacía.
  if (!records.length) return null;
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const storageKey = `${RECORD_BACKUP_PREFIX}${timestamp}`;
  const { error } = await admin.from("funnel_storage").insert({
    storage_key: storageKey,
    scope: "shared",
    owner_id: null,
    value: records,
    updated_by: userId,
    updated_at: new Date().toISOString()
  });
  if (error) throw error;
  await audit(admin, userId, "RECORD_SNAPSHOT_CREATED", storageKey, { reason, count: records.length });

  const { data: snapshots } = await admin.from("funnel_storage")
    .select("storage_key")
    .like("storage_key", `${RECORD_BACKUP_PREFIX}%`)
    .eq("scope", "shared")
    .is("owner_id", null)
    .order("updated_at", { ascending: false });
  const obsolete = (snapshots || []).slice(20).map((row: any) => row.storage_key);
  for (let start = 0; start < obsolete.length; start += 100) {
    await admin.from("funnel_storage").delete().in("storage_key", obsolete.slice(start, start + 100));
  }
  return storageKey;
}

function chunkManifest(value: string) {
  const parsed = jsonValue(value);
  if (!parsed?.__chunkedStorage || !["a", "b"].includes(String(parsed.generation))) return null;
  const chunks = Number(parsed.chunks);
  if (!Number.isInteger(chunks) || chunks < 1 || chunks > 100) return null;
  return { generation: String(parsed.generation), chunks };
}

async function purgeObsoleteStorageChunks(admin: any, storageKey: string, scope: string, ownerId: string | null, value: string) {
  if (!CHUNKED_ROOT_KEYS.has(storageKey)) return 0;
  let query = admin.from("funnel_storage").select("storage_key")
    .eq("scope", scope)
    .like("storage_key", `${storageKey}::chunk::%`);
  query = ownerId ? query.eq("owner_id", ownerId) : query.is("owner_id", null);
  const { data, error } = await query;
  if (error) throw error;

  const manifest = chunkManifest(value);
  const strictChunk = new RegExp(`^${storageKey.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}::chunk::([ab])::(\\d+)$`);
  const obsolete = (data || []).map((row: any) => String(row.storage_key || "")).filter((candidate: string) => {
    const match = candidate.match(strictChunk);
    if (!match) return false;
    if (!manifest) return true;
    return match[1] !== manifest.generation || Number(match[2]) >= manifest.chunks;
  });
  for (let start = 0; start < obsolete.length; start += 100) {
    let remove = admin.from("funnel_storage").delete().in("storage_key", obsolete.slice(start, start + 100)).eq("scope", scope);
    remove = ownerId ? remove.eq("owner_id", ownerId) : remove.is("owner_id", null);
    const { error: deleteError } = await remove;
    if (deleteError) throw deleteError;
  }
  return obsolete.length;
}

export async function GET(request: Request) {
  const auth = await authenticatedProfile(request);
  if (!auth) return Response.json({ error: "Sesión inválida" }, { status: 401 });
  const url = new URL(request.url), key = String(url.searchParams.get("key") || "").slice(0, 160);
  const scope = url.searchParams.get("scope") === "personal" ? "personal" : "shared";
  if (key===POSVENTA_KEY && (scope!=="shared" || !canUsePosventa(auth.profile))) return Response.json({error:"Sin acceso a BDC Posventa"},{status:403});
  if(key===POSVENTA_DELIVERIES_KEY){
    if(scope!=="shared"||!canUsePosventa(auth.profile))return Response.json({error:"Sin acceso a BDC Posventa"},{status:403});
    const {data,error}=await auth.admin.from("funnel_storage").select("value").eq("storage_key",FI_KEY).eq("scope","shared").is("owner_id",null).maybeSingle();
    if(error)return Response.json({error:error.message},{status:400});
    const parsed=jsonValue(data?.value),access=await recordScope(auth.admin,auth.profile);
    const deliveries=(Array.isArray(parsed?.deliveryOperations)?parsed.deliveryOperations:[]).filter((row:any)=>scopeAllows(access,row.branch,row.manager)).map((row:any)=>({id:row.id,status:row.status,actualDate:row.actualDate,branch:row.branch,manager:row.manager,vendor:row.vendor,client:row.client,vin:row.vin,unit:row.unit,brand:row.brand,phone:row.phone,email:row.email}));
    return Response.json({value:JSON.stringify(deliveries)});
  }
  if (key === "profile") return Response.json({ value: JSON.stringify(auth.profile) });
  if (key === RECORD_BACKUPS_KEY) {
    if (!isAdmin(auth.profile)) return Response.json({ error: "Solo un administrador puede consultar respaldos" }, { status: 403 });
    if (mfaRequired(auth)) return Response.json({ error: "Se requiere verificación MFA", code: "MFA_REQUIRED" }, { status: 403 });
    const { data, error } = await auth.admin.from("funnel_storage")
      .select("storage_key,updated_at,updated_by,value")
      .or(`storage_key.like.${RECORD_BACKUP_PREFIX}%,storage_key.like.${RECORD_DAILY_BACKUP_PREFIX}%`)
      .eq("scope", "shared")
      .is("owner_id", null)
      .order("updated_at", { ascending: false })
      .limit(20);
    if (error) return Response.json({ error: error.message }, { status: 400 });
    return Response.json({
      backups: (data || []).map((row: any) => ({
        key: row.storage_key,
        createdAt: row.updated_at,
        createdBy: row.updated_by,
        count: Array.isArray(row.value) ? row.value.length : Number(row.value?.count || 0),
        storageItems: Number(row.value?.storageItems || 0),
        profiles: Number(row.value?.profiles || 0),
        appointments: Number(row.value?.appointments || 0),
        publicLinks: Number(row.value?.publicLinks || 0),
        type: String(row.storage_key).startsWith(RECORD_DAILY_BACKUP_PREFIX) ? "scheduled" : "internal"
      }))
    });
  }
  if (key === SECURITY_ALERTS_KEY) {
    if (!isAdmin(auth.profile)) return Response.json({ error: "Solo un administrador puede consultar las alertas" }, { status: 403 });
    if (mfaRequired(auth)) return Response.json({ error: "Se requiere verificaciÃ³n MFA", code: "MFA_REQUIRED" }, { status: 403 });
    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const { data: events, error } = await auth.admin
      .from("funnel_audit_log")
      .select("id,user_id,action,storage_key,detail,created_at")
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .limit(500);
    if (error) return Response.json({ error: error.message }, { status: 400 });

    const userIds = [...new Set((events || []).map((event: any) => event.user_id).filter(Boolean))];
    const { data: profiles } = userIds.length
      ? await auth.admin.from("funnel_profiles").select("id,name,email").in("id", userIds)
      : { data: [] as any[] };
    const actors = new Map((profiles || []).map((profile: any) => [profile.id, profile.name || profile.email]));
    const rules: Record<string, { severity: string; title: string; recommendation: string }> = {
      PERMANENT_DELETE: { severity: "critical", title: "EliminaciÃ³n permanente", recommendation: "Confirma que la eliminaciÃ³n fue autorizada y conserva la evidencia." },
      RECORDS_CLEARED_FOR_REPLACE: { severity: "critical", title: "Base comercial vaciada para reemplazo", recommendation: "Verifica que la importaciÃ³n de reemplazo haya concluido correctamente." },
      RECORDS_IMPORT_PARTIAL: { severity: "high", title: "ImportaciÃ³n incompleta", recommendation: "Revisa el error, corrige el archivo y vuelve a cargar Ãºnicamente el periodo afectado." },
      ACCESS_DENIED: { severity: "high", title: "Intento de acceso fuera del alcance", recommendation: "Valida los permisos del usuario y confirma que el intento sea legÃ­timo." },
      MFA_REQUIRED: { severity: "medium", title: "OperaciÃ³n detenida por falta de MFA", recommendation: "Solicita al usuario completar la verificaciÃ³n de dos factores." },
      RECORDS_VALIDATION_FAILED: { severity: "medium", title: "Archivo rechazado por validaciÃ³n", recommendation: "Corrige estructura, periodos o sucursales antes de reintentar." },
      USERS_REPLACED: { severity: "medium", title: "Usuarios o permisos modificados", recommendation: "Revisa que altas, bajas y alcances correspondan a la autorizaciÃ³n." }
    };
    const actionable = (events || []).filter((event: any) => rules[event.action]);
    const deniedByUser = new Map<string, number>();
    const recentLimit = Date.now() - 15 * 60 * 1000;
    actionable.forEach((event: any) => {
      if (event.action === "ACCESS_DENIED" && new Date(event.created_at).getTime() >= recentLimit) {
        const key = String(event.user_id || "unknown");
        deniedByUser.set(key, (deniedByUser.get(key) || 0) + 1);
      }
    });
    const alerts = actionable.map((event: any) => ({
      id: String(event.id),
      action: event.action,
      ...rules[event.action],
      actor: actors.get(event.user_id) || "Usuario no disponible",
      storageKey: event.storage_key,
      detail: event.detail || {},
      occurredAt: event.created_at
    }));
    for (const [userId, count] of deniedByUser) {
      if (count >= 5) alerts.unshift({
        id: `repeated-access-${userId}`,
        action: "REPEATED_ACCESS_DENIED",
        severity: "critical",
        title: "Accesos denegados repetidos",
        recommendation: "Revisa inmediatamente la cuenta, su alcance y las sesiones activas.",
        actor: actors.get(userId) || "Usuario no disponible",
        storageKey: "control de acceso",
        detail: { attempts: count, windowMinutes: 15 },
        occurredAt: new Date().toISOString()
      });
    }
    const totals = alerts.reduce((result: Record<string, number>, alert: any) => {
      result[alert.severity] = (result[alert.severity] || 0) + 1;
      return result;
    }, { critical: 0, high: 0, medium: 0 });
    return Response.json({ value: JSON.stringify({
      generatedAt: new Date().toISOString(),
      periodDays: 30,
      totals,
      alerts: alerts.slice(0, 100)
    }) });
  }
  if (key === USERS_KEY) {
    if (mfaRequired(auth)) return Response.json({ error: "Se requiere verificación MFA", code: "MFA_REQUIRED" }, { status: 403 });
    const query = auth.admin.from("funnel_profiles").select("*").order("name");
    const { data, error } = isAdmin(auth.profile) ? await query : await query.eq("id", auth.profile.id);
    if (error) return Response.json({ error: error.message }, { status: 400 });
    return Response.json({ value: JSON.stringify((data || []).map(appUser)) });
  }
  if (key === RECORDS_KEY) {
    const page = Math.max(0, Number(url.searchParams.get("page") || 0));
    const limit = Math.min(1000, Math.max(1, Number(url.searchParams.get("limit") || 1000)));
    const from = page * limit;
    const access = await recordScope(auth.admin, auth.profile);
    if (!access.unrestricted && access.branches.size === 0) {
      // No confundir un perfil sin sucursales asignadas con una base vacía.
      // El cliente usa este estado para mostrar una advertencia de acceso, no
      // la pantalla de recuperación/migración.
      return Response.json({ value: "[]", hasMore: false, status: "NO_BRANCH_SCOPE" });
    }
    let recordsQuery = auth.admin.from("funnel_records").select("payload")
      .order("month").order("branch").order("manager").order("advisor");
    if (!access.unrestricted) recordsQuery = recordsQuery.in("branch", access.queryBranches);
    if (access.manager) recordsQuery = recordsQuery.ilike("manager", access.manager);
    const { data, error } = await recordsQuery.range(from, from + limit - 1);
    if (error) return Response.json({ error: error.message }, { status: 400 });
    return Response.json({
      value: JSON.stringify((data || []).map(row => row.payload)),
      hasMore: (data || []).length === limit,
      status: "OK",
      unrestricted: access.unrestricted
    });
  }
  const ownerId = owner(auth.profile, scope);
  let storageQuery = auth.admin.from("funnel_storage").select("value,updated_at").eq("storage_key", key).eq("scope", scope);
  storageQuery = ownerId ? storageQuery.eq("owner_id", ownerId) : storageQuery.is("owner_id", null);
  const { data, error } = await storageQuery.maybeSingle();
  if (error) return Response.json({ error: error.message }, { status: 400 });
  if (!data) return Response.json({ error: "No encontrado" }, { status: 404 });
  if(key===INVENTORY_KEY){
    if(scope!=="shared")return Response.json({error:"Inventario requiere ámbito compartido"},{status:400});
    const parsed=jsonValue(data.value),version=data.updated_at||null;
    if(!parsed||!Array.isArray(parsed.records)||(parsed.openingRecords!=null&&!Array.isArray(parsed.openingRecords)))return Response.json({error:"El inventario almacenado tiene un formato inválido; se bloqueó su edición."},{status:500});
    const access=await recordScope(auth.admin,auth.profile),allowed=(row:any)=>access.unrestricted||inventoryRowAllowed(row,access.queryBranches);
    const records=(Array.isArray(parsed.records)?parsed.records:[]).filter(allowed),openingRecords=(Array.isArray(parsed.openingRecords)?parsed.openingRecords:[]).filter(allowed);
    const vinKey=(value:any)=>String(value||'').toUpperCase().replace(/[^A-Z0-9]/g,''),vins=new Set(records.map((row:any)=>vinKey(row.unitId)).filter((vin:string)=>/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)));
    let movementFlags:any={complete:true,checkedAt:new Date().toISOString(),deliveries:[],sales:[]};
    if(vins.size){
      const {data:related,error:relatedError}=await auth.admin.from("funnel_storage").select("storage_key,value").in("storage_key",[FI_KEY,SALES_KEY]).eq("scope","shared").is("owner_id",null);
      if(relatedError)movementFlags={complete:false,checkedAt:new Date().toISOString(),deliveries:[],sales:[]};
      else{let deliveries:any[]=[],sales:any[]=[];for(const entry of related||[]){const payload=jsonValue(entry.value);if(!payload||typeof payload!=="object"){movementFlags.complete=false;continue;}if(entry.storage_key===FI_KEY){if(payload.deliveryOperations!=null&&!Array.isArray(payload.deliveryOperations)){movementFlags.complete=false;continue;}deliveries=payload.deliveryOperations||[];}if(entry.storage_key===SALES_KEY){if(payload.records!=null&&!Array.isArray(payload.records)){movementFlags.complete=false;continue;}sales=payload.records||[];}}Object.assign(movementFlags,selectInventoryMovementFlags(records,deliveries,sales));}
    }
    const result=isAdmin(auth.profile)?{...parsed,records,openingRecords,movementFlags}:{records,openingRecords,movementFlags};
    return salesResponse(JSON.stringify(result),url.searchParams.get("transport")==="gzip",{updatedAt:version});
  }
  if(key===POSVENTA_KEY && !isAdmin(auth.profile)){
    const access=await recordScope(auth.admin,auth.profile), rows=jsonValue(data.value);
    return Response.json({value:JSON.stringify((Array.isArray(rows)?rows:[]).filter((row:any)=>scopeAllows(access,row.branch,row.manager)))});
  }
  if (key === FI_KEY && !isAdmin(auth.profile)) {
    const access = await recordScope(auth.admin, auth.profile);
    const parsed = jsonValue(data.value) || {};
    const filtered = {
      records: (Array.isArray(parsed.records) ? parsed.records : []).filter((row: any) => scopeAllows(access, row.branch, row.manager)),
      targets: (Array.isArray(parsed.targets) ? parsed.targets : []).filter((row: any) => scopeAllows(access, row.branch)),
      productivity: (Array.isArray(parsed.productivity) ? parsed.productivity : []).filter((row: any) => scopeAllows(access, row.branch)),
      penetration: (Array.isArray(parsed.penetration) ? parsed.penetration : []).filter((row: any) => scopeAllows(access, row.branch)),
      productivityProjects: Array.isArray(parsed.productivityProjects) ? parsed.productivityProjects : []
    };
    return Response.json({ value: JSON.stringify(filtered) });
  }
  if (key === SALES_KEY && !isAdmin(auth.profile)) {
    const access = await recordScope(auth.admin, auth.profile);
    const parsed = jsonValue(data.value) || {};
    return salesResponse(JSON.stringify({
      records: (Array.isArray(parsed.records) ? parsed.records : []).filter((row: any) => scopeAllows(access, row.branch, row.manager))
    }),url.searchParams.get("transport")==="gzip");
  }
  if (key === CHECKIN_KEY && !isAdmin(auth.profile)) {
    const access = await recordScope(auth.admin, auth.profile);
    const parsed = jsonValue(data.value) || {};
    return Response.json({ value: JSON.stringify({
      records: (Array.isArray(parsed.records) ? parsed.records : []).filter((row: any) => scopeAllows(access, row.branch, row.manager)),
      vehicles: Array.isArray(parsed.vehicles) ? parsed.vehicles : [],
      sourceDetails: Array.isArray(parsed.sourceDetails) ? parsed.sourceDetails : []
    }) });
  }
  const resultValue=typeof data.value === "string" ? data.value : JSON.stringify(data.value);
  if(key===SALES_KEY)return salesResponse(resultValue,url.searchParams.get("transport")==="gzip");
  return Response.json({ value: resultValue });
}

export async function POST(request: Request) {
  const auth = await authenticatedProfile(request);
  if (auth && mfaRequired(auth)) {
    await audit(auth.admin, auth.user.id, "MFA_REQUIRED", "POST");
    return Response.json({ error: "Se requiere verificación MFA para modificar información", code: "MFA_REQUIRED" }, { status: 403 });
  }
  if (!auth) return Response.json({ error: "Sesión inválida" }, { status: 401 });
  const body = await request.json() as { key?: string; value?: string; scope?: string; mode?: string; expectedUpdatedAt?: string | null };
  const key = String(body.key || "").slice(0, 160);
  let value = String(body.value || "");
  if((key===SALES_KEY||key===INVENTORY_KEY)&&value.startsWith(SALES_GZIP_PREFIX)){
    if(value.length>3_800_000)return Response.json({error:"La información excede el tamaño seguro de envío"},{status:413});
    try{value=gunzipSync(Buffer.from(value.slice(SALES_GZIP_PREFIX.length),"base64"),{maxOutputLength:12_000_000}).toString("utf8");}
    catch{return Response.json({error:"No fue posible descomprimir la información o supera el límite"},{status:400});}
  }
  const scope = body.scope === "personal" ? "personal" : "shared";
  if (!key || value.length > 12_000_000) return Response.json({ error: "Datos inválidos" }, { status: 400 });
  const securedKey = permissionKey(key);
  if(key===POSVENTA_KEY){
    if(scope!=="shared"||!canUsePosventa(auth.profile,true))return Response.json({error:"Sin permiso de captura de BDC Posventa"},{status:403});
    const incoming=jsonValue(value);
    if(!Array.isArray(incoming)||incoming.length>10000||incoming.some((row:any)=>!row||typeof row!=="object"||!String(row.id||"").trim()||!String(row.branch||"").trim()||!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(row.month||""))))return Response.json({error:"Hay encuestas sin identificador, sucursal o periodo válido"},{status:400});
    const access=await recordScope(auth.admin,auth.profile);
    if(incoming.some((row:any)=>!scopeAllows(access,row.branch,row.manager)))return Response.json({error:"Hay encuestas fuera del alcance del usuario"},{status:403});
    let saved=false;
    for(let attempt=0;attempt<5&&!saved;attempt++){
      const {data:stored,error:readError}=await auth.admin.from("funnel_storage").select("value,updated_at").eq("storage_key",key).eq("scope","shared").is("owner_id",null).maybeSingle();
      if(readError)return Response.json({error:readError.message},{status:400});
      const current=jsonValue(stored?.value), rows=Array.isArray(current)?current:[], byId=new Map(rows.map((row:any)=>[String(row.id),row]));
      for(const row of incoming){const old:any=byId.get(String(row.id));if(old&&!scopeAllows(access,old.branch,old.manager))return Response.json({error:"No puedes modificar una encuesta fuera de tu alcance"},{status:403});if(old&&row.importInsertOnly===true)continue;if(old&&Object.prototype.hasOwnProperty.call(row,"expectedUpdatedAt")&&(old.updatedAt||null)!==(row.expectedUpdatedAt||null))return Response.json({error:"Esta encuesta fue modificada por otra persona. Cierra el formulario y actualiza antes de guardar."},{status:409});const {importInsertOnly,expectedUpdatedAt,...safeRow}=row;byId.set(String(row.id),safeRow);}
      const merged=JSON.stringify([...byId.values()]);if(merged.length>12_000_000)return Response.json({error:"Posventa excede la capacidad de almacenamiento disponible"},{status:400});
      const updatedAt=new Date(Math.max(Date.now(),stored?.updated_at?new Date(stored.updated_at).getTime()+1:0)).toISOString();
      if(stored){let query=auth.admin.from("funnel_storage").update({value:merged,updated_by:auth.user.id,updated_at:updatedAt}).eq("storage_key",key).eq("scope","shared").is("owner_id",null);query=stored.updated_at?query.eq("updated_at",stored.updated_at):query.is("updated_at",null);const {data:changed,error}=await query.select("updated_at");if(error)return Response.json({error:error.message},{status:400});saved=Boolean(changed?.length);}
      else{const {error}=await auth.admin.from("funnel_storage").insert({storage_key:key,scope:"shared",owner_id:null,value:merged,updated_by:auth.user.id,updated_at:updatedAt});if(!error)saved=true;else if(error.code!=="23505")return Response.json({error:error.message},{status:400});}
    }
    if(!saved)return Response.json({error:"La base cambió durante el guardado. Actualiza e inténtalo de nuevo."},{status:409});
    await audit(auth.admin,auth.user.id,"POSVENTA_UPSERTED",key,{count:incoming.length});return Response.json({ok:true});
  }
  if (scope === "shared" && ADMIN_KEYS.has(securedKey) && !isAdmin(auth.profile)) return Response.json({ error: "Solo un administrador puede modificar esta información" }, { status: 403 });
  if (key === "funnel-kpi-vehicle-media-v1") {
    const entries = jsonValue(value);
    if (scope !== "shared" || !Array.isArray(entries) || entries.length > 1000 || value.length > 8_000_000 || entries.some((row:any) => !row || typeof row.brand !== "string" || typeof row.name !== "string" || !row.brand.trim() || !row.name.trim() || row.brand.length > 100 || row.name.length > 150 || !["", "Autos", "SUV", "Pick up", "Van", "Eléctricos"].includes(row.category || "") || (row.image && (typeof row.image !== "string" || row.image.length > 300_000 || !/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(row.image))))) return Response.json({error:"Catálogo de imágenes inválido o demasiado grande"},{status:400});
  }
  if (scope === "shared" && CAPTURE_KEYS.has(securedKey) && !canCaptureModule(auth.profile,CAPTURE_KEY_MODULE.get(securedKey) || "")) return Response.json({ error: "Tu perfil no tiene permiso de captura para este módulo" }, { status: 403 });

  if(key===INVENTORY_KEY){
    if(scope!=="shared")return Response.json({error:"Inventario requiere ámbito compartido"},{status:400});
    if(!Object.prototype.hasOwnProperty.call(body,"expectedUpdatedAt"))return Response.json({error:"Actualiza la plataforma antes de guardar Inventarios; esta versión protege contra cambios simultáneos."},{status:409});
    const incoming=jsonValue(value);
    if(incoming&&typeof incoming==='object')delete incoming.movementFlags;
    const openingsProvided=Boolean(incoming&&Object.prototype.hasOwnProperty.call(incoming,'openingRecords'));
    if(!incoming||!Array.isArray(incoming.records)||(openingsProvided&&!Array.isArray(incoming.openingRecords))||incoming.records.length>100000||(openingsProvided&&incoming.openingRecords.length>100000))return Response.json({error:"Estructura de inventario inválida"},{status:400});
    if(!openingsProvided)incoming.openingRecords=[];
    if([...incoming.records,...incoming.openingRecords].some((row:any)=>!row||typeof row!=="object"||!row.id||!row.period||!row.branch||!validToroInventoryOwnership(row)))return Response.json({error:"Hay registros de inventario inválidos o con una zona que no corresponde a su propietario"},{status:400});
    const {data:stored,error:readError}=await auth.admin.from("funnel_storage").select("value,updated_at").eq("storage_key",key).eq("scope","shared").is("owner_id",null).maybeSingle();
    if(readError)return Response.json({error:readError.message},{status:400});
    const actualVersion=stored?.updated_at||null,expectedVersion=body.expectedUpdatedAt||null;
    if(!sameInventoryVersion(actualVersion,expectedVersion))return Response.json({error:"El inventario cambió desde que lo abriste. Actualiza la plataforma y vuelve a revisar antes de guardar; no se guardaron cambios."},{status:409});
    const current=stored?jsonValue(stored.value):{records:[],openingRecords:[]};
    if(!current||!Array.isArray(current.records)||(current.openingRecords!=null&&!Array.isArray(current.openingRecords)))return Response.json({error:"El inventario guardado tiene un formato inválido; no se realizaron cambios"},{status:500});
    let merged:any={...current,...incoming};
    if(!isAdmin(auth.profile)){
      const access=await recordScope(auth.admin,auth.profile);
      if(!openingsProvided)incoming.openingRecords=(Array.isArray(current.openingRecords)?current.openingRecords:[]).filter((row:any)=>inventoryRowAllowed(row,access.queryBranches));
      try{merged=mergeScopedInventory(current,incoming,access.queryBranches);}catch(error:any){return Response.json({error:error.message||"Inventario fuera de tu zona"},{status:403});}
    }
    else if(!openingsProvided)merged.openingRecords=Array.isArray(current.openingRecords)?current.openingRecords:[];
    delete merged.movementFlags;
    if(Array.isArray(current.records)&&current.records.length>0&&merged.records.length===0)return Response.json({error:"Se bloqueó un reemplazo vacío de todo el inventario. No se guardaron cambios."},{status:409});
    const duplicateVins=inventoryDuplicateSharedVins(merged.records);
    if(duplicateVins)return Response.json({error:`Hay ${duplicateVins} VIN repetidos en un mismo periodo de inventario compartido. Revisa las unidades antes de guardar.`},{status:409});
    const payload=JSON.stringify(merged);
    if(payload.length>12_000_000)return Response.json({error:"Inventario excede el tamaño permitido; no se guardaron cambios."},{status:400});
    const updatedAt=new Date(Math.max(Date.now(),stored?.updated_at?new Date(stored.updated_at).getTime()+1:0)).toISOString();
    let savedVersion=updatedAt;
    if(stored){let query=auth.admin.from("funnel_storage").update({value:payload,updated_by:auth.user.id,updated_at:updatedAt}).eq("storage_key",key).eq("scope","shared").is("owner_id",null);query=stored.updated_at?query.eq("updated_at",stored.updated_at):query.is("updated_at",null);const {data:changed,error}=await query.select("updated_at");if(error)return Response.json({error:error.message},{status:400});if(!changed?.length)return Response.json({error:"El inventario cambió durante el guardado. Actualiza e inténtalo de nuevo."},{status:409});savedVersion=changed[0].updated_at||updatedAt;}
    else{const {data:created,error}=await auth.admin.from("funnel_storage").insert({storage_key:key,scope:"shared",owner_id:null,value:payload,updated_by:auth.user.id,updated_at:updatedAt}).select("updated_at").single();if(error)return Response.json({error:error.code==="23505"?"El inventario cambió durante el guardado. Actualiza e inténtalo de nuevo.":error.message},{status:error.code==="23505"?409:400});savedVersion=created?.updated_at||updatedAt;}
    await audit(auth.admin,auth.user.id,"INVENTORY_UPSERTED",key,{records:merged.records.length,openingRecords:merged.openingRecords.length});
    return Response.json({ok:true,updatedAt:savedVersion});
  }

  if (key === FI_KEY) {
    const incoming = jsonValue(value);
    if (!incoming || !Array.isArray(incoming.records) || !Array.isArray(incoming.targets)) return Response.json({ error: "Estructura F&I inválida" }, { status: 400 });
    incoming.productivity = Array.isArray(incoming.productivity) ? incoming.productivity : [];
    incoming.penetration = Array.isArray(incoming.penetration) ? incoming.penetration : [];
    incoming.productivityProjects = Array.isArray(incoming.productivityProjects) ? incoming.productivityProjects.map((value:any)=>String(value).trim()).filter(Boolean).slice(0,30) : [];
    const validMonth = (row: any) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(row?.month || ""));
    if ([...incoming.productivity,...incoming.penetration].some((row: any) => !validMonth(row) || !String(row.branch || "").trim())) return Response.json({ error: "Resultados contiene periodos o sucursales inválidos" }, { status: 400 });
    if (incoming.records.some((row: any) => !validMonth(row) || !String(row.branch || "").trim() || !String(row.manager || "").trim()) || incoming.targets.some((row: any) => !validMonth(row) || !String(row.branch || "").trim())) return Response.json({ error: "F&I contiene periodos, sucursales o gerentes inválidos" }, { status: 400 });
    if (incoming.records.length > 10000 || incoming.targets.length > 5000) return Response.json({ error: "F&I excede el límite de registros permitido" }, { status: 400 });
    if (!isAdmin(auth.profile)) {
      const access = await recordScope(auth.admin, auth.profile);
      const invalid = incoming.records.some((row: any) => !scopeAllows(access,row.branch,row.manager)) || [...incoming.targets,...incoming.productivity,...incoming.penetration].some((row: any) => !scopeAllows(access,row.branch));
      if (invalid) { await audit(auth.admin,auth.user.id,"ACCESS_DENIED",key,{reason:"FI_SCOPE"}); return Response.json({error:"Hay registros F&I fuera de tu alcance"},{status:403}); }
      const { data: stored } = await auth.admin.from("funnel_storage").select("value").eq("storage_key",key).eq("scope",scope).is("owner_id",null).maybeSingle();
      const current = jsonValue(stored?.value) || {records:[],targets:[]};
      incoming.records = [...(Array.isArray(current.records)?current.records:[]).filter((row:any)=>!scopeAllows(access,row.branch,row.manager)),...incoming.records];
      incoming.targets = [...(Array.isArray(current.targets)?current.targets:[]).filter((row:any)=>!scopeAllows(access,row.branch)),...incoming.targets];
      incoming.productivity = [...(Array.isArray(current.productivity)?current.productivity:[]).filter((row:any)=>!scopeAllows(access,row.branch)),...incoming.productivity];
      incoming.penetration = [...(Array.isArray(current.penetration)?current.penetration:[]).filter((row:any)=>!scopeAllows(access,row.branch)),...incoming.penetration];
    }
    const fiValue=JSON.stringify(incoming);
    const { error } = await auth.admin.from("funnel_storage").upsert({storage_key:key,scope,owner_id:owner(auth.profile,scope),value:fiValue,updated_by:auth.user.id,updated_at:new Date().toISOString()},{onConflict:"storage_key,scope,owner_key"});
    if(error)return Response.json({error:error.message},{status:400});
    await audit(auth.admin,auth.user.id,"FI_STORAGE_UPSERTED",key,{records:incoming.records.length,targets:incoming.targets.length});
    return Response.json({ok:true});
  }

  if (key === SALES_KEY) {
    const incoming = jsonValue(value);
    if (!incoming || !Array.isArray(incoming.records)) return Response.json({error:"Estructura de Ventas inválida"},{status:400});
    incoming.apvAliases=Array.isArray(incoming.apvAliases)?incoming.apvAliases:[];
    if (incoming.records.length > 25000) return Response.json({error:"Ventas excede el límite de registros permitido"},{status:400});
    if(incoming.apvAliases.length>5000||incoming.apvAliases.some((row:any)=>!row||typeof row!=="object"||!String(row.id||"").trim()||!String(row.branch||"").trim()||!String(row.sourceName||"").trim()||!String(row.targetName||"").trim()))return Response.json({error:"La homologación de APV contiene filas inválidas"},{status:400});
    const invalid = incoming.records.some((row:any)=>!row||typeof row!=="object"||!String(row.id||"").trim()||!/^\d{4}-\d{2}-\d{2}$/.test(String(row.date||""))||!String(row.invoiceNumber||"").trim()||!String(row.branch||"").trim()||!String(row.vin||"").trim());
    if (invalid) return Response.json({error:"Ventas contiene registros sin fecha, factura, sucursal, VIN o identificador"},{status:400});
    if (!isAdmin(auth.profile)) {
      const access=await recordScope(auth.admin,auth.profile);
      if(incoming.records.some((row:any)=>!scopeAllows(access,row.branch,row.manager))){await audit(auth.admin,auth.user.id,"ACCESS_DENIED",key,{reason:"SALES_SCOPE"});return Response.json({error:"Hay ventas fuera de tu alcance"},{status:403});}
      const {data:stored}=await auth.admin.from("funnel_storage").select("value").eq("storage_key",key).eq("scope",scope).is("owner_id",null).maybeSingle();
      const current=jsonValue(stored?.value)||{records:[],apvAliases:[]};
      incoming.records=[...(Array.isArray(current.records)?current.records:[]).filter((row:any)=>!scopeAllows(access,row.branch,row.manager)),...incoming.records];
      // El GET limitado no entrega equivalencias; conservarlas evita que una
      // importación de un perfil operativo las borre accidentalmente.
      incoming.apvAliases=Array.isArray(current.apvAliases)?current.apvAliases:[];
    }
    const salesValue=JSON.stringify({records:incoming.records,apvAliases:incoming.apvAliases});
    const {error}=await auth.admin.from("funnel_storage").upsert({storage_key:key,scope,owner_id:owner(auth.profile,scope),value:salesValue,updated_by:auth.user.id,updated_at:new Date().toISOString()},{onConflict:"storage_key,scope,owner_key"});
    if(error)return Response.json({error:error.message},{status:400});
    await audit(auth.admin,auth.user.id,"SALES_STORAGE_UPSERTED",key,{records:incoming.records.length,apvAliases:incoming.apvAliases.length});
    return Response.json({ok:true});
  }

  if (key === CHECKIN_KEY) {
    const incoming = jsonValue(value);
    if (!incoming || !Array.isArray(incoming.records) || !Array.isArray(incoming.vehicles)) return Response.json({ error:"Estructura de Check In inválida" }, { status:400 });
    incoming.sourceDetails = Array.isArray(incoming.sourceDetails) ? incoming.sourceDetails : [];
    if (incoming.records.length > 100000 || incoming.vehicles.length > 1000 || incoming.sourceDetails.length > 1000) return Response.json({ error:"Check In excede el límite permitido" }, { status:400 });
    const invalidRecord = incoming.records.some((row:any) => !row || typeof row !== "object" || !String(row.id || "").trim() || !String(row.name || "").trim() || !String(row.phone || "").trim() || !String(row.branch || "").trim() || !String(row.advisor || "").trim() || !String(row.createdAt || "").trim());
    const invalidVehicle = incoming.vehicles.some((row:any) => !row || typeof row !== "object" || !String(row.id || "").trim() || !String(row.brand || "").trim() || !String(row.name || "").trim());
    const invalidSourceDetail = incoming.sourceDetails.some((row:any) => !row || typeof row !== "object" || !String(row.id || "").trim() || !String(row.source || "").trim() || !String(row.name || "").trim());
    if (invalidRecord || invalidVehicle || invalidSourceDetail) return Response.json({ error:"Check In contiene datos obligatorios inválidos" }, { status:400 });
    let records = incoming.records;
    let vehicles = incoming.vehicles;
    let sourceDetails = incoming.sourceDetails;
    if (!isAdmin(auth.profile)) {
      const access = await recordScope(auth.admin, auth.profile);
      if (incoming.records.some((row:any) => !scopeAllows(access, row.branch, row.manager))) {
        await audit(auth.admin, auth.user.id, "ACCESS_DENIED", key, { reason:"CHECKIN_SCOPE" });
        return Response.json({ error:"Hay Check In fuera del alcance de tu usuario" }, { status:403 });
      }
      const { data: stored } = await auth.admin.from("funnel_storage").select("value").eq("storage_key",key).eq("scope",scope).is("owner_id",null).maybeSingle();
      const current = jsonValue(stored?.value) || { records:[], vehicles:[], sourceDetails:[] };
      records = [...(Array.isArray(current.records) ? current.records : []).filter((row:any) => !scopeAllows(access,row.branch,row.manager)), ...incoming.records];
      // El catálogo de unidades se controla exclusivamente desde el perfil administrador.
      vehicles = Array.isArray(current.vehicles) ? current.vehicles : [];
      sourceDetails = Array.isArray(current.sourceDetails) ? current.sourceDetails : [];
    }
    const checkInValue = JSON.stringify({ records, vehicles, sourceDetails });
    const { error } = await auth.admin.from("funnel_storage").upsert({ storage_key:key, scope, owner_id:owner(auth.profile,scope), value:checkInValue, updated_by:auth.user.id, updated_at:new Date().toISOString() },{ onConflict:"storage_key,scope,owner_key" });
    if (error) return Response.json({ error:error.message }, { status:400 });
    await audit(auth.admin, auth.user.id, "CHECKIN_STORAGE_UPSERTED", key, { records:records.length, vehicles:vehicles.length, sourceDetails:sourceDetails.length });
    return Response.json({ ok:true });
  }

  if (key === USERS_KEY) {
    if (!isAdmin(auth.profile)) return Response.json({ error: "Sin permiso" }, { status: 403 });
    const users = JSON.parse(value || "[]");
    if (!Array.isArray(users)) return Response.json({ error: "Usuarios inválidos" }, { status: 400 });
    const { data: existingProfiles } = await auth.admin.from("funnel_profiles").select("id,email");
    const retained = new Set<string>();
    for (const user of users) {
      let id = String(user.id || "");
      const existing = (existingProfiles || []).find(row => row.id === id || row.email?.toLowerCase() === String(user.username || "").toLowerCase());
      if (existing) {
        id = existing.id;
        const password = String(user.password || "");
        if (password) {
          if (!strongPassword(password)) return Response.json({ error: `La nueva contraseña de ${user.name || user.username} debe tener 12 caracteres, mayúscula, minúscula, número y símbolo` }, { status: 400 });
          const updatedAuth = await auth.admin.auth.admin.updateUserById(id, {
            password,
            user_metadata: { name: user.name }
          });
          if (updatedAuth.error) return Response.json({ error: updatedAuth.error.message }, { status: 400 });
        }
      }
      else {
        const email = String(user.username || "").trim().toLowerCase();
        const password = String(user.password || "");
        if (!email.includes("@") || !strongPassword(password)) return Response.json({ error: `El usuario ${user.name || email} necesita correo válido y contraseña de 12 caracteres con mayúscula, minúscula, número y símbolo` }, { status: 400 });
        const created = await auth.admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { name: user.name } });
        if (created.error || !created.data.user) return Response.json({ error: created.error?.message }, { status: 400 });
        id = created.data.user.id;
      }
      retained.add(id);
      const profile = {
        id, email: String(user.username).toLowerCase(), name: user.name || user.username,
        role: user.role || "capturista", active: user.active !== false, branch: user.sucursal || null,
        branches: user.branches || [], brands: user.brands || [], manager: user.manager || null,
        permissions: { views: user.customViews || [], canCapture: Boolean(user.customCanCapture), captureFields: user.captureFields || [], moduleAccess: user.moduleAccess || null }
      };
      const { error } = await auth.admin.from("funnel_profiles").upsert(profile);
      if (error) return Response.json({ error: error.message }, { status: 400 });
    }
    for (const profile of existingProfiles || []) {
      if (profile.id !== auth.user.id && !retained.has(profile.id)) {
        await auth.admin.auth.admin.deleteUser(profile.id);
      }
    }
    await audit(auth.admin, auth.user.id, "USERS_REPLACED", key, { count: users.length });
    return Response.json({ ok: true });
  }

  if (key === RECORDS_KEY) {
    const access = await recordScope(auth.admin, auth.profile);
    if (body.mode === "snapshot-now") {
      const snapshotKey = await ensureRecordSnapshot(auth.admin, auth.user.id, "confirmed-state", true);
      return Response.json({ ok: true, snapshotKey });
    }
    if (body.mode === "restore-snapshot") {
      if (!isAdmin(auth.profile)) return Response.json({ error: "Solo un administrador puede restaurar respaldos" }, { status: 403 });
      const snapshotKey = value.trim();
      if (!snapshotKey.startsWith(RECORD_BACKUP_PREFIX) && !snapshotKey.startsWith(RECORD_DAILY_BACKUP_PREFIX)) {
        return Response.json({ error: "Respaldo inválido" }, { status: 400 });
      }
      const { data: snapshot, error: snapshotError } = await auth.admin.from("funnel_storage")
        .select("value")
        .eq("storage_key", snapshotKey)
        .eq("scope", "shared")
        .is("owner_id", null)
        .maybeSingle();
      if (snapshotError || !snapshot) return Response.json({ error: snapshotError?.message || "El respaldo ya no existe" }, { status: 404 });
      let snapshotRows = Array.isArray(snapshot.value) ? snapshot.value : jsonValue(snapshot.value);
      let platformSnapshot: any = null;
      if (!Array.isArray(snapshotRows) && snapshotRows?.__dailyRecordBackup) {
        const dailyManifest = snapshotRows;
        const dataKey = String(snapshotRows.dataKey || "");
        if (!dataKey.startsWith(RECORD_DATA_BACKUP_PREFIX)) return Response.json({ error: "El respaldo diario está dañado" }, { status: 400 });
        const { data: dataSnapshot, error: dataError } = await auth.admin.from("funnel_storage")
          .select("value")
          .eq("storage_key", dataKey)
          .eq("scope", "shared")
          .is("owner_id", null)
          .maybeSingle();
        if (dataError || !dataSnapshot) return Response.json({ error: dataError?.message || "No se encontró la fotografía de ese día" }, { status: 404 });
        snapshotRows = Array.isArray(dataSnapshot.value) ? dataSnapshot.value : jsonValue(dataSnapshot.value);
        const platformDataKey = String(dailyManifest.platformDataKey || "");
        if (platformDataKey.startsWith(RECORD_DATA_BACKUP_PREFIX)) {
          const { data: platformData, error: platformError } = await auth.admin.from("funnel_storage")
            .select("value")
            .eq("storage_key", platformDataKey)
            .eq("scope", "shared")
            .is("owner_id", null)
            .maybeSingle();
          if (platformError || !platformData) return Response.json({ error: platformError?.message || "No se encontró la configuración de ese día" }, { status: 404 });
          platformSnapshot = typeof platformData.value === "string" ? jsonValue(platformData.value) : platformData.value;
        }
      }
      const hasPlatformSnapshot = Number(platformSnapshot?.version || 0) >= 1;
      if (!Array.isArray(snapshotRows) || (!snapshotRows.length && !hasPlatformSnapshot)) {
        return Response.json({ error: "El respaldo está vacío o dañado" }, { status: 400 });
      }
      if (snapshotRows.length) {
        const validationError = validateRecordRows(snapshotRows.slice(0, 1000));
        if (validationError) return Response.json({ error: validationError }, { status: 400 });
        await ensureRecordSnapshot(auth.admin, auth.user.id, "before-restore");
        const { error: restoreError } = await auth.admin.rpc("replace_funnel_records", {
          p_records: snapshotRows,
          p_user_id: auth.user.id
        });
        if (restoreError) return Response.json({ error: restoreError.message }, { status: 400 });
      }
      if (hasPlatformSnapshot) {
        const storageRows = Array.isArray(platformSnapshot.storage) ? platformSnapshot.storage : [];
        for (let start = 0; start < storageRows.length; start += 100) {
          const rows = storageRows.slice(start, start + 100).map((row: any) => ({
            storage_key: row.storage_key,
            scope: row.scope,
            owner_id: row.owner_id || null,
            value: row.value,
            updated_by: auth.user.id,
            updated_at: new Date().toISOString()
          }));
          const { error: storageRestoreError } = await auth.admin.from("funnel_storage")
            .upsert(rows, { onConflict: "storage_key,scope,owner_key" });
          if (storageRestoreError) return Response.json({ error: `Los registros se restauraron, pero falló la configuración: ${storageRestoreError.message}` }, { status: 500 });
        }
        const profiles = Array.isArray(platformSnapshot.profiles) ? platformSnapshot.profiles : [];
        for (let start = 0; start < profiles.length; start += 100) {
          const safeProfiles = profiles.slice(start, start + 100).map((profile: any) => profile.id === auth.user.id
            ? { ...profile, role: auth.profile.role, active: true }
            : profile);
          const { error: profilesRestoreError } = await auth.admin.from("funnel_profiles").upsert(safeProfiles);
          if (profilesRestoreError) return Response.json({ error: `La información se restauró, pero fallaron los perfiles: ${profilesRestoreError.message}` }, { status: 500 });
        }
        const appointments = Array.isArray(platformSnapshot.appointments) ? platformSnapshot.appointments : [];
        for (let start = 0; start < appointments.length; start += 100) {
          const safeAppointments = appointments.slice(start, start + 100).map((appointment: any) => ({
            ...appointment,
            // El usuario que confirmó pudo haber sido dado de baja después del
            // corte; la cita se recupera sin arriesgar una violación de llave foránea.
            confirmed_by: null
          }));
          const { error: appointmentsRestoreError } = await auth.admin.from("funnel_sales_appointments")
            .upsert(safeAppointments, { onConflict: "id" });
          if (appointmentsRestoreError) return Response.json({ error: `La información se restauró, pero fallaron las citas APV: ${appointmentsRestoreError.message}` }, { status: 500 });
        }
        const publicLinks = Array.isArray(platformSnapshot.publicLinks) ? platformSnapshot.publicLinks : [];
        for (let start = 0; start < publicLinks.length; start += 100) {
          const safeLinks = publicLinks.slice(start, start + 100).map((link: any) => ({
            ...link,
            // Una restauración no debe reactivar enlaces públicos antiguos.
            active: false,
            updated_by: null,
            updated_at: new Date().toISOString()
          }));
          const { error: linksRestoreError } = await auth.admin.from("funnel_public_links")
            .upsert(safeLinks, { onConflict: "link_key" });
          if (linksRestoreError) return Response.json({ error: `La información se restauró, pero fallaron los enlaces públicos: ${linksRestoreError.message}` }, { status: 500 });
        }
      }
      await audit(auth.admin, auth.user.id, "RECORD_SNAPSHOT_RESTORED", snapshotKey, {
        count: snapshotRows.length,
        platformRestored: hasPlatformSnapshot,
        appointmentsRestored: Array.isArray(platformSnapshot?.appointments) ? platformSnapshot.appointments.length : 0,
        publicLinksRestored: Array.isArray(platformSnapshot?.publicLinks) ? platformSnapshot.publicLinks.length : 0
      });
      return Response.json({
        ok: true,
        count: snapshotRows.length,
        platformRestored: hasPlatformSnapshot,
        appointmentsRestored: Array.isArray(platformSnapshot?.appointments) ? platformSnapshot.appointments.length : 0,
        publicLinksRestored: Array.isArray(platformSnapshot?.publicLinks) ? platformSnapshot.publicLinks.length : 0
      });
    }
    if (body.mode === "delete-ids") {
      const ids = JSON.parse(value || "[]");
      if (!Array.isArray(ids) || ids.length > 500 || ids.some(id => !String(id || "").trim())) {
        return Response.json({ error: "Identificadores de registros inválidos" }, { status: 400 });
      }
      if (!ids.length) return Response.json({ ok: true, deleted: 0 });
      const normalizedIds = Array.from(new Set(ids.map(id => String(id).trim())));
      const { data: candidates, error: readError } = await auth.admin
        .from("funnel_records")
        .select("id,branch,manager")
        .in("id", normalizedIds);
      if (readError) return Response.json({ error: readError.message }, { status: 400 });
      const unauthorized = (candidates || []).find(row => !scopeAllows(access, row.branch, row.manager));
      if (unauthorized) {
        await audit(auth.admin, auth.user.id, "ACCESS_DENIED", key, { mode: body.mode, id: unauthorized.id });
        return Response.json({ error: "Hay registros fuera de tu alcance" }, { status: 403 });
      }
      await ensureRecordSnapshot(auth.admin, auth.user.id, "delete-ids");
      const { error: deleteError } = await auth.admin.from("funnel_records").delete().in("id", normalizedIds);
      if (deleteError) return Response.json({ error: deleteError.message }, { status: 400 });
      await audit(auth.admin, auth.user.id, "RECORDS_DELETED_BY_ID", key, { count: normalizedIds.length });
      return Response.json({ ok: true, deleted: normalizedIds.length });
    }
    if (body.mode === "clear") {
      await audit(auth.admin, auth.user.id, "RECORDS_CLEAR_BLOCKED", key);
      return Response.json({
        error: "Protección de datos: el vaciado total de registros está deshabilitado."
      }, { status: 410 });
    }
    if (body.mode === "delete-periods") {
      const periods = JSON.parse(value || "[]");
      if (!Array.isArray(periods) || periods.length > 250) {
        return Response.json({ error: "Periodos de importación inválidos" }, { status: 400 });
      }
      await ensureRecordSnapshot(auth.admin, auth.user.id, "delete-periods");
      let deleted = 0;
      for (const period of periods) {
        const branch = String(period?.sucursal || "").trim();
        const month = String(period?.month || "").trim();
        if (!branch || !month) continue;
        if (!scopeAllows(access, branch, period?.manager)) {
          await audit(auth.admin, auth.user.id, "ACCESS_DENIED", key, { mode: body.mode, branch, month });
          return Response.json({ error: `No tienes permiso para modificar ${branch}` }, { status: 403 });
        }
        // Los catálogos antiguos podían guardar la misma sucursal con otra
        // capitalización (p. ej. ZACATECAS) mientras la plantilla actual usa
        // "Zacatecas". Una igualdad sensible a mayúsculas dejaba vivas las
        // filas anteriores y la recarga terminaba mostrando dos gerentes.
        let deleteQuery = auth.admin.from("funnel_records").delete().ilike("branch", branch).eq("month", month);
        if (access.manager) deleteQuery = deleteQuery.ilike("manager", access.manager);
        const { error } = await deleteQuery;
        if (error) return Response.json({ error: error.message }, { status: 400 });
        deleted++;
      }
      await audit(auth.admin, auth.user.id, "RECORD_PERIODS_REPLACED", key, { periods: deleted });
      return Response.json({ ok: true });
    }
    const rows = JSON.parse(value || "[]");
    if (!Array.isArray(rows)) return Response.json({ error: "Registros inválidos" }, { status: 400 });
    const validationError = validateRecordRows(rows);
    if (validationError) {
      await audit(auth.admin, auth.user.id, "RECORDS_VALIDATION_FAILED", key, { error: validationError });
      return Response.json({ error: validationError }, { status: 400 });
    }
    const unauthorized = rows.find(row => !scopeAllows(access, row?.sucursal, row?.manager));
    if (unauthorized) {
      await audit(auth.admin, auth.user.id, "ACCESS_DENIED", key, {
        mode: body.mode || "replace",
        branch: unauthorized?.sucursal,
        manager: unauthorized?.manager
      });
      return Response.json({ error: `No tienes permiso para modificar ${unauthorized?.sucursal || "esa sucursal"}` }, { status: 403 });
    }
    const rowsById = new Map<string, any>();
    for (const row of rows) {
      const normalized = {
        ...row,
        id: String(row?.id || "").trim() || createHash("sha256").update(JSON.stringify(row)).digest("hex")
      };
      rowsById.set(normalized.id, normalized);
    }
    const normalizedRows = Array.from(rowsById.values());
    const databaseRows = normalizedRows.map((row: any) => ({
      id: row.id,
      month: String(row.month || ""),
      branch: String(row.sucursal || ""),
      manager: String(row.manager || "SIN ASIGNAR"),
      advisor: String(row.vendor || "SIN ASIGNAR"),
      payload: row,
      updated_by: auth.user.id,
      updated_at: new Date().toISOString()
    }));

    // Sólo se aceptan lotes confirmables. Los clientes antiguos intentaban
    // borrar toda la tabla antes de insertar y podían dejarla vacía si la red
    // fallaba entre ambas operaciones.
    if (body.mode !== "append") {
      await audit(auth.admin, auth.user.id, "UNSAFE_RECORD_REPLACE_BLOCKED", key);
      return Response.json({
        error: "Protección de datos: utiliza actualización por lotes; el reemplazo destructivo está deshabilitado."
      }, { status: 410 });
    }
    await ensureRecordSnapshot(auth.admin, auth.user.id, "append-or-update");
    for (let start = 0; start < databaseRows.length; start += 400) {
      const { error: insertError } = await auth.admin
        .from("funnel_records")
        .upsert(databaseRows.slice(start, start + 400), { onConflict: "id" });
      if (insertError) {
        await audit(auth.admin, auth.user.id, "RECORDS_IMPORT_PARTIAL", key, {
          inserted: start,
          total: databaseRows.length,
          error: insertError.message
        });
        return Response.json({
          error: `La importación se detuvo después de ${start} registros: ${insertError.message}`
        }, { status: 400 });
      }
    }
    await audit(auth.admin, auth.user.id, body.mode === "append" ? "RECORDS_BATCH_APPENDED" : "RECORDS_REPLACED", key, { count: normalizedRows.length });
    return Response.json({ ok: true });
  }

  const ownerId = owner(auth.profile, scope);
  const { error } = await auth.admin.from("funnel_storage").upsert({
    storage_key: key, scope, owner_id: ownerId, value, updated_by: auth.user.id, updated_at: new Date().toISOString()
  }, { onConflict: "storage_key,scope,owner_key" });
  if (error) return Response.json({ error: error.message }, { status: 400 });
  let purgedChunks = 0;
  try {
    purgedChunks = await purgeObsoleteStorageChunks(auth.admin, key, scope, ownerId, value);
  } catch (cleanupError: any) {
    await audit(auth.admin, auth.user.id, "STORAGE_CHUNK_CLEANUP_FAILED", key, { error: cleanupError?.message || String(cleanupError) });
    // El valor principal ya quedó confirmado. Un fallo al retirar fragmentos
    // obsoletos no debe hacer que el cliente interprete la escritura como
    // fallida y vuelva a mostrar una versión anterior.
    await audit(auth.admin, auth.user.id, "STORAGE_UPSERTED", key, { cleanupWarning: true });
    return Response.json({ ok: true, purgedChunks: 0, cleanupWarning: true });
  }
  await audit(auth.admin, auth.user.id, "STORAGE_UPSERTED", key);
  if (purgedChunks) await audit(auth.admin, auth.user.id, "OBSOLETE_STORAGE_CHUNKS_PURGED", key, { count: purgedChunks });
  return Response.json({ ok: true, purgedChunks });
}

export async function DELETE(request: Request) {
  const auth = await authenticatedProfile(request);
  if (auth && mfaRequired(auth)) {
    await audit(auth.admin, auth.user.id, "MFA_REQUIRED", "DELETE");
    return Response.json({ error: "Se requiere verificación MFA para eliminar información", code: "MFA_REQUIRED" }, { status: 403 });
  }
  if (!auth) return Response.json({ error: "Sesión inválida" }, { status: 401 });
  const url = new URL(request.url), key = String(url.searchParams.get("key") || "").slice(0, 160);
  const scope = url.searchParams.get("scope") === "personal" ? "personal" : "shared";
  if (scope === "shared" && !isAdmin(auth.profile)) return Response.json({ error: "Sin permiso" }, { status: 403 });
  if (key === RECORDS_KEY) {
    await audit(auth.admin, auth.user.id, "RECORDS_DELETE_ALL_BLOCKED", key);
    return Response.json({
      error: "Protección de datos: no se permite eliminar toda la base comercial desde la aplicación."
    }, { status: 410 });
  } else {
    const ownerId = owner(auth.profile, scope);
    if (CHUNKED_ROOT_KEYS.has(key)) {
      let chunkQuery = auth.admin.from("funnel_storage").select("storage_key").eq("scope", scope).like("storage_key", `${key}::chunk::%`);
      chunkQuery = ownerId ? chunkQuery.eq("owner_id", ownerId) : chunkQuery.is("owner_id", null);
      const { data: chunkRows, error: chunkReadError } = await chunkQuery;
      if (chunkReadError) return Response.json({ error: chunkReadError.message }, { status: 400 });
      const strictChunk = new RegExp(`^${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}::chunk::[ab]::\\d+$`);
      const chunkKeys = (chunkRows || []).map((row: any) => String(row.storage_key || "")).filter((candidate: string) => strictChunk.test(candidate));
      if (chunkKeys.length) {
        let chunkDelete = auth.admin.from("funnel_storage").delete().in("storage_key", chunkKeys).eq("scope", scope);
        chunkDelete = ownerId ? chunkDelete.eq("owner_id", ownerId) : chunkDelete.is("owner_id", null);
        const { error: chunkDeleteError } = await chunkDelete;
        if (chunkDeleteError) return Response.json({ error: chunkDeleteError.message }, { status: 400 });
      }
    }
    let deleteQuery = auth.admin.from("funnel_storage").delete().eq("storage_key", key).eq("scope", scope);
    deleteQuery = ownerId ? deleteQuery.eq("owner_id", ownerId) : deleteQuery.is("owner_id", null);
    const { error } = await deleteQuery;
    if (error) return Response.json({ error: error.message }, { status: 400 });
  }
  await audit(auth.admin, auth.user.id, "PERMANENT_DELETE", key);
  return Response.json({ ok: true, permanent: true });
}
