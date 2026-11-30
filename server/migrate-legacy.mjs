/**
 * Importa un respaldo MySQL al PostgreSQL que sirve Firebase Data Connect.
 * Reutiliza la clínica, el usuario y el profesional ya existentes; nunca crea credenciales.
 * Modo de revisión: --dry-run.
 */
import './env.mjs';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { from as copyFrom } from 'pg-copy-streams';
import { pipeline } from 'node:stream/promises';
import { Connector } from '@google-cloud/cloud-sql-connector';
import { GoogleAuth } from 'google-auth-library';

const dumpPath = resolve(process.cwd(), process.env.LEGACY_SQL_FILE || 'DATARESPNOV2026 20261109 1049.sql');
const dryRun = process.argv.includes('--dry-run');
const dump = readFileSync(dumpPath, 'utf8');

// Lee exclusivamente INSERTs del dump con parser de literales SQL, nunca ejecuta el dump.
function readInserts(table) {
  const out = [];
  const re = new RegExp('INSERT INTO `' + table + '` \\(([^)]*)\\) VALUES\\s*([\\s\\S]*?);', 'g');
  let m;
  while ((m = re.exec(dump))) {
    const columns = [...m[1].matchAll(/`([^`]+)`/g)].map(x => x[1]);
    const s = m[2]; let i = 0;
    while (i < s.length) {
      while (i < s.length && !s.startsWith('(', i)) i++;
      if (i >= s.length) break;
      i++; const values = []; let token = '', quoted = false, ended = false;
      while (i < s.length) {
        const c = s[i++];
        if (quoted) {
          if (c === '\\' && i < s.length) { const n=s[i++]; token += ({n:'\n',r:'\r',t:'\t',b:'\b',0:'\0'}[n] ?? n); }
          else if (c === "'") { if (s[i] === "'") { token += "'"; i++; } else quoted = false; }
          else token += c;
        } else if (c === "'") quoted = true;
        else if (c === ',' || c === ')') {
          const raw=token.trim(); values.push(raw.toUpperCase()==='NULL' ? null : raw);
          token=''; if (c === ')') { ended=true; break; }
        } else token += c;
      }
      if (!ended) break;
      const row=Object.fromEntries(columns.map((c,j)=>[c,values[j] ?? null]));
      out.push(row);
    }
  }
  return out;
}
function* iterateInsertValues(table, statementIndex=0) {
  const re=new RegExp('INSERT INTO `' + table + '` \\(([^)]*)\\) VALUES\\s*([\\s\\S]*?);','g');
  let match,index=0;
  while((match=re.exec(dump))){
    if(index++<statementIndex) continue;
    const columns=[...match[1].matchAll(/`([^`]+)`/g)].map(x=>x[1]),s=match[2];let i=0;
    while(i<s.length){while(i<s.length&&!s.startsWith('(',i))i++;if(i>=s.length)break;i++;const values=[];let token='',quoted=false,ended=false;
      while(i<s.length){const c=s[i++];if(quoted){if(c==='\\'&&i<s.length){const n=s[i++];token+=({n:'\n',r:'\r',t:'\t',b:'\b',0:'\0'}[n]??n);}else if(c==="'"){if(s[i]==="'"){token+="'";i++;}else quoted=false;}else token+=c;}else if(c==="'")quoted=true;else if(c===','||c===')'){const raw=token.trim();values.push(raw.toUpperCase()==='NULL'?null:raw);token='';if(c===')'){ended=true;break;}}else token+=c;}
      if(!ended)break;yield Object.fromEntries(columns.map((c,j)=>[c,values[j]??null]));
    }
  }
}
function* iterateInsertRows(table) {
  const re=new RegExp('INSERT INTO `' + table + '` \\(([^)]*)\\) VALUES\\s*([\\s\\S]*?);','g');let match;
  while((match=re.exec(dump))){const columns=[...match[1].matchAll(/`([^`]+)`/g)].map(x=>x[1]),s=match[2];let i=0;
    while(i<s.length){while(i<s.length&&!s.startsWith('(',i))i++;if(i>=s.length)break;i++;const values=[];let token='',quoted=false,ended=false;
      while(i<s.length){const c=s[i++];if(quoted){if(c==='\\'&&i<s.length){const n=s[i++];token+=({n:'\n',r:'\r',t:'\t',b:'\b',0:'\0'}[n]??n);}else if(c==="'"){if(s[i]==="'"){token+="'";i++;}else quoted=false;}else token+=c;}else if(c==="'")quoted=true;else if(c===','||c===')'){const raw=token.trim();values.push(raw.toUpperCase()==='NULL'?null:raw);token='';if(c===')'){ended=true;break;}}else token+=c;}
      if(!ended)break;yield Object.fromEntries(columns.map((c,j)=>[c,values[j]??null]));
    }
  }
}
const clean = v => { if (v == null) return null; const x=String(v).trim(); return x || null; };
const date = v => { const x=clean(v); return !x || x.startsWith('0000-00-00') ? null : x.slice(0,10); };
const truth = v => ['1','true','si','sí'].includes(String(v ?? '').trim().toLowerCase());
const json = v => JSON.stringify(v ?? {});
const stableUuid = value => { const h=createHash('md5').update(value).digest('hex'); return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20,32)}`; };
const id = stableUuid;
const copyCsv = async (client, table, columns, rows) => {
  const stage=`migration_stage_${table}`;
  await client.query(`create temporary table ${stage} (like public.${table} including defaults) on commit drop`);
  const stream=client.query(copyFrom(`COPY ${stage} (${columns.join(',')}) FROM STDIN WITH (FORMAT csv, NULL '\\N')`));
  async function* csvRows(){ for(const row of rows){yield Buffer.from(row.map(value=>{if(value===null||value===undefined)return '\\N';if(typeof value==='object')value=JSON.stringify(value);return '"'+String(value).replaceAll('"','""')+'"';}).join(',')+'\n');}}
  await pipeline(csvRows(),stream);
  const insertColumns=columns.join(',');
  const updates=columns.filter(column=>!['id','created_at'].includes(column)).map(column=>`${column}=excluded.${column}`).join(',');
  await client.query(`insert into public.${table} (${insertColumns}) select ${insertColumns} from ${stage} on conflict (id) do update set ${updates}`);
};
const splitName = v => { const p=(clean(v)||'').split(/\s+/); return [p.shift()||null,p.join(' ')||null]; };
const byBatches = async (rows, batchSize, callback) => {
  for(let start=0;start<rows.length;start+=batchSize) await callback(rows.slice(start,start+batchSize),start);
};
function timestamp(d, value) {
  const match=String(value||'').trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?$/i);
  let hour=match?Number(match[1]):9, minute=match?Number(match[2]):0;
  if(match?.[3]) { const meridiem=match[3].toUpperCase(); hour=hour%12+(meridiem==='PM'?12:0); }
  if(hour>23||minute>59) {hour=9;minute=0;}
  const [year,month,day]=d.split('-').map(Number);
  // Managua permanece UTC-6; el dump no contiene zona horaria.
  return new Date(Date.UTC(year,month-1,day,hour+6,minute)).toISOString();
}
const patientRows=readInserts('pacientes'), appointmentRows=readInserts('citas');
const consultationRows=[...readInserts('consulta').map(x=>({...x,__legacySource:'consulta'})),...readInserts('consultamv').map(x=>({...x,__legacySource:'consultamv'}))];
const consultationLegacyIds=new Map(consultationRows.map((row,index)=>[row,`consulta-${index}`]));
const diagRows=readInserts('diag_hist');
const mobileDiagRows=readInserts('diag_histpmv'), cieRows=readInserts('diagoms'), recipeRows=readInserts('recipes'),
  specialtyRows=readInserts('especial'), officeRows=readInserts('consultorios'), anamnesisCatalog=readInserts('anamex');
const uniquePatientRows=[...new Map(patientRows.filter(x=>clean(x.historia)).map(x=>[clean(x.historia),x])).values()];
const counts={dump:{patientRows:patientRows.length,uniquePatients:uniquePatientRows.length,appointments:appointmentRows.length,consultations:consultationRows.length,diagnosisRows:diagRows.length+mobileDiagRows.length,recipes:recipeRows.length,cie10:cieRows.length}};
console.log(`Respaldo: ${counts.dump.uniquePatients} historias de paciente únicas (${patientRows.length} filas), ${appointmentRows.length} citas, ${consultationRows.length} consultas, ${counts.dump.diagnosisRows} diagnósticos y ${recipeRows.length} recetas.`);
if (dryRun) process.exit(0);
let connector;
let pool;
if(process.env.DATABASE_URL) pool=new pg.Pool({connectionString:process.env.DATABASE_URL,ssl:process.env.PGSSLMODE==='require'?{rejectUnauthorized:false}:undefined,max:4});
else {
  const svc=JSON.parse(readFileSync(resolve(process.cwd(),process.env.FIREBASE_SERVICE_ACCOUNT||'servicekey.json'),'utf8'));
  const auth=new GoogleAuth({credentials:svc,scopes:['https://www.googleapis.com/auth/cloud-platform']});
  connector=new Connector({auth});
  const options=await connector.getOptions({instanceConnectionName:`${svc.project_id}:us-east4:${process.env.CLOUD_SQL_INSTANCE||'studio-9955473018-e374d-service-fdc'}`,authType:'IAM',ipType:'PUBLIC'});
  const dbUser=`${svc.client_email.replace(/\.gserviceaccount\.com$/,'')}`;
  pool=new pg.Pool({...options,user:dbUser,database:process.env.CLOUD_SQL_DATABASE||'fdcdb',max:1,connectionTimeoutMillis:60000,statement_timeout:0,idleTimeoutMillis:0});
}
let runSummary={};
try {
  const dbcheck=await pool.query("select current_database() db, current_schema() schema");
  console.log(`Conectado a PostgreSQL ${dbcheck.rows[0].db}/${dbcheck.rows[0].schema}.`);

  const client=await pool.connect();
  await client.query('begin');
  try {
    console.log('Iniciando UPSERT con IDs deterministas y perfiles existentes.');
    const clinicResult=await client.query(`select id from public.clinics where code='LEGACY'`);
    if(clinicResult.rowCount!==1) throw new Error(`Se esperaba una clínica LEGACY existente; se encontraron ${clinicResult.rowCount}. No se creó ni alteró ninguna clínica.`);
    const cl=clinicResult.rows[0].id;
    const userResult=await client.query(`select id from public.users where clinic_id=$1 and is_active order by created_at limit 1`,[cl]);
    if(!userResult.rowCount) throw new Error('No hay un usuario activo en la clínica LEGACY; se detiene la migración sin crear cuentas.');
    const user=userResult.rows[0];
    const professionalResult=await client.query(`select id from public.professionals where clinic_id=$1 and is_active order by created_at limit 1`,[cl]);
    if(!professionalResult.rowCount) throw new Error('No hay un profesional activo en la clínica LEGACY; se detiene la migración sin crear perfiles.');
    const professional=professionalResult.rows[0];

    const beforeCounts={};
    for(const t of ['patients','appointments','consultations']) beforeCounts[t]=Number((await client.query(`select count(*)::int n from public.${t} where clinic_id=$1`,[cl])).rows[0].n);

    for (const x of specialtyRows) await client.query(`insert into public.specialties(id,clinic_id,code,name,is_active,created_at,updated_at) values($1,$2,$3,$4,true,now(),now()) on conflict(id) do update set name=excluded.name,updated_at=now()`,[stableUuid('specialty:'+clean(x.codigo)),cl,clean(x.codigo)||'OT',clean(x.nombre)||'Otra']);
    for (const x of officeRows) await client.query(`insert into public.offices(id,clinic_id,code,name,is_active,created_at,updated_at) values($1,$2,$3,$4,true,now(),now()) on conflict(id) do update set name=excluded.name,updated_at=now()`,[stableUuid('office:'+clean(x.codigo)),cl,clean(x.codigo)||'OT',clean(x.nombre)||'Otro']);
    // IDs de pacientes deterministas: repetición de la migración actualiza, no duplica.
    const patientCopyRows=[];
    const existingPatientRows=(await client.query(`select id,record_number,document_number,full_name from public.patients where clinic_id=$1`,[cl])).rows;
    const indexBy=(field,normalize) => {
      const index=new Map();
      for(const row of existingPatientRows){const key=normalize(row[field]);if(!key)continue;const list=index.get(key)||[];list.push(row);index.set(key,list);}
      return index;
    };
    const recordIndex=indexBy('record_number',v=>clean(v));
    const documentIndex=indexBy('document_number',v=>clean(v)?.toUpperCase().replace(/[^A-Z0-9]/g,''));
    const nameIndex=indexBy('full_name',v=>clean(v)?.toLocaleUpperCase().replace(/\s+/g,' '));
    const resolvedSourceIds=new Set();
    let patientUpdates=0,patientInserts=0;
    const uniqueMatch=(index,key)=>{const candidates=index.get(key)||[];return candidates.length===1?candidates[0]:null;};
    for (const x of uniquePatientRows) {
      const record=clean(x.historia); if(!record) continue;
      const document=clean(x.cedula);
      const fullName=clean(x.nombre)||record;
      const match=uniqueMatch(recordIndex,record)
        ||(document?uniqueMatch(documentIndex,document.toUpperCase().replace(/[^A-Z0-9]/g,'')):null)
        ||uniqueMatch(nameIndex,fullName.toLocaleUpperCase().replace(/\s+/g,' '));
      const patientId=match?.id||stableUuid('patient:'+record);
      if(resolvedSourceIds.has(patientId)) throw new Error('Dos historias del respaldo coinciden con el mismo paciente existente; se cancela para evitar mezclar historiales.');
      resolvedSourceIds.add(patientId);
      if(match) patientUpdates++; else patientInserts++;
      const [first,last]=splitName(x.nombre);
      const sex=({'1':'M','2':'F','3':'X'})[clean(x.sexo)]||'U';
      const marital=({'0':'desconocido','1':'soltero','2':'casado','3':'union_libre','4':'divorciado','5':'viudo'})[clean(x.edocivil)]||'desconocido';
      patientCopyRows.push([patientId,cl,record,document?'cedula':'sin_documento',document,fullName,first,last,date(x.fec_nac),truth(x.fallecido),sex,marital,clean(x.sangre),clean(x.lugarnac),clean(x.estado),clean(x.pais),clean(x.dirhab),clean(x.telfhab),clean(x.email),clean(x.profesion),truth(x.particular),clean(x.rutafoto),clean(x.alergicoa),clean(x.diag),clean(x.represen),clean(x.cedrepresentante),clean(x.dirrepresentante),clean(x.telfrepresentante),clean(x.emailrepresentante),clean(x.religion),truth(x.suspendido),clean(x.motivosuspend),clean(x.nota),user.id,json({legacyReference:x.referencia,ageAtImport:x.edad,skinColor:x.color,race:x.raza,referral:x.refiere,habits:x.habitos,vaccines:x.vacunas,legacyInsurance:x.seguro}),new Date().toISOString(),new Date().toISOString()]);
    }
    await copyCsv(client,'patients',['id','clinic_id','record_number','document_type','document_number','full_name','first_name','last_name','birth_date','deceased','sex','marital_status','blood_type','birth_place','state','country','address','phone','email','occupation','is_private','photo_url','allergies_notes','current_diagnosis_summary','guardian_name','guardian_document','guardian_address','guardian_phone','guardian_email','religion','is_suspended','suspension_reason','notes','created_by_id','metadata','created_at','updated_at'],patientCopyRows);
    console.log(`Pacientes cargados: ${uniquePatientRows.length}.`);
    const persistedPatients=await client.query('select id,record_number from public.patients where clinic_id=$1',[cl]);
    const patientIds=new Map(persistedPatients.rows.map(x=>[clean(x.record_number),x.id]));
    const patientId=async rec=>patientIds.get(rec);
    const patientUuid=record=>stableUuid('patient:'+record);
    const specialtyIds=new Map(specialtyRows.map(x=>[clean(x.codigo),stableUuid('specialty:'+clean(x.codigo))]));
    const officeIds=new Map(officeRows.map(x=>[clean(x.codigo),stableUuid('office:'+clean(x.codigo))]));
    const appointmentCopyRows=[];
    await byBatches(appointmentRows, 250, async (batch,baseIndex) => { for (let localIndex=0;localIndex<batch.length;localIndex++) { const x=batch[localIndex];
      const p=patientIds.get(clean(x.historia)); if(!p) continue;
      const d=date(x.fechacita)||date(x.proxcita); if(!d) continue;
      const stamp=timestamp(d,clean(x.horacita)||clean(x.proxhora)||'09:00 AM');
      const end=new Date(new Date(stamp).getTime()+30*60000).toISOString();
      const aStatuses={0:'programada',1:'atendida',2:'confirmada',3:'no_asistio',4:'cancelada',5:'cancelada'};
      const legacyId=`cita-${baseIndex+localIndex}`;
      appointmentCopyRows.push([stableUuid(`appointment:${legacyId}`),cl,p,professional.id,specialtyIds.get(clean(x.especial))||null,officeIds.get(clean(x.consultori))||null,stamp,end,30,clean(x.motivo)||'Consulta',aStatuses[String(Number(x.statuscons))]||'programada',clean(x.comentario),'legacy',legacyId,clean(x.statuscons),user.id,json({legacyIdFromDump:clean(x.idcita),legacyProfessional:x.medico,legacyClinic:x.empresa}),new Date().toISOString(),new Date().toISOString()]);
    }});
    await copyCsv(client,'appointments',['id','clinic_id','patient_id','professional_id','specialty_id','office_id','duration_minutes','starts_at','ends_at','legacy_id','legacy_status','metadata','notes','reason','source','status','created_by_id','created_at','updated_at'],appointmentCopyRows.map(r=>[r[0],r[1],r[2],r[3],r[4],r[5],r[8],r[6],r[7],r[13],r[14],r[16],r[11],r[9],'legacy',r[10],r[15],r[17],r[18]]));
    console.log('Citas importadas.');
    // Consulta principal y móvil se conservan ambas; pid/fecha forman clave heredada.
    let ci=0; const consultationCopyRows=[];
    await byBatches(consultationRows, 250, async (batch,baseIndex) => { for (let localIndex=0;localIndex<batch.length;localIndex++) { const x=batch[localIndex];
      const p=patientIds.get(clean(x.historia)); const d=date(x.fecha); if(!p||!d) continue;
      const stamp=timestamp(d,clean(x.hora)||'09:00 AM');
      const legacyId=consultationLegacyIds.get(x);
      const current=x.enfermac||x.enfermedad||''; const physical=x.exfisico||x.examfisico||''; const studies=x.estudios||''; const diagnosis=x.concdiag||''; const treatment=x.tratamient||'';
      const type='consulta';
      // Las consultas del respaldo legacy son atenciones históricas completadas.
      // "firmada" es el estado final disponible en el modelo actual de la PWA.
      const cstatus='firmada';
      consultationCopyRows.push([stableUuid(`consultation:${cl}:${legacyId}`),cl,p,professional.id,specialtyIds.get(clean(x.especial))||null,type,stamp,date(x.proxcita),clean(x.motivo),clean(current),clean(physical),clean(studies),clean(diagnosis),clean(treatment),clean(x.motevoluc),clean(treatment),cstatus,'legacy',legacyId,user.id,json({legacyPid:x.pid,legacyDoctor:x.medico,legacyUser:x.usuario,legacyType:x.tipohis})]);
    }});
    await copyCsv(client,'consultations',['id','clinic_id','patient_id','professional_id','consultation_type','consulted_at','next_visit_at','reason','current_illness','physical_exam','studies','diagnosis_notes','treatment_plan','evolution','plan','status','source','legacy_id','metadata','created_by_id','created_at','updated_at'],consultationCopyRows.map(r=>[r[0],r[1],r[2],r[3],r[5],r[6],r[7],r[8],r[9],r[10],r[11],r[12],r[13],r[14],r[15],r[16],r[17],r[18],r[20],r[19],new Date().toISOString(),new Date().toISOString()]));
    console.log('Consultas importadas.');
    const consultationMap=new Map();
    const persistedConsultations=await client.query("select id,patient_id,consulted_at::date as consultation_date from public.consultations where clinic_id=$1 and source='legacy'",[cl]);
    for(const row of persistedConsultations.rows) consultationMap.set(`${row.patient_id}|${date(row.consultation_date)}`,row.id);
    // Antecedentes textuales completos en detalles; CIE-10 oficiales van separados.
    const cieEntries=[...new Map(cieRows.map(x=>[clean(x.codigo)?.replace(/\s+/g,''),clean(x.descriptor)]).filter(([code,description])=>code&&description))];
    await byBatches(cieEntries, 1000, async batch=>{const args=[];const values=batch.map(([code,description],i)=>{const n=i*4;args.push(code,description,new Date().toISOString(),new Date().toISOString());return `($${n+1},$${n+2},true,$${n+3},$${n+4})`;});await client.query(`insert into public.cie10_codes(code,description,is_billable,created_at,updated_at) values ${values.join(',')} on conflict(code) do update set description=excluded.description,updated_at=now()`,args);});
    for(let di=0;di<diagRows.length+mobileDiagRows.length;di++){const x=[...diagRows,...mobileDiagRows][di],p=patientIds.get(clean(x.historia)); if(!p||!clean(x.descrip||x.nomprocoms)) continue; const rawCode=clean(x.codigo), code=rawCode?.replace(/\s+/g,''); const cie=code&&(await client.query('select code from public.cie10_codes where code=$1',[code])).rows[0]?.code; const text=clean(x.descrip||x.nomprocoms); await client.query(`insert into public.patient_history(id,patient_id,category,description,details,is_active,recorded_at,recorded_by_id,created_at,updated_at) values($1,$2,'otro',$3,$4::jsonb,true,coalesce($5::date,now()),$6,now(),now()) on conflict(id) do update set details=excluded.details,recorded_at=excluded.recorded_at,recorded_by_id=excluded.recorded_by_id,updated_at=now()`,[id(`history-${di}`),p,text,json({legacyCode:rawCode,notes:x.notas,professionalCode:x.medico,cie10Code:cie}),date(x.fecha),user.id]);}
    for(const x of consultationRows){const p=patientIds.get(clean(x.historia)),d=date(x.fecha),legacyId=consultationLegacyIds.get(x);if(p&&d)consultationMap.set(`${p}|${d}`,id(`consultation:${cl}:${legacyId}`));}
    console.log('Se conservan las respuestas de anamnesis ya existentes; el UPSERT cubre pacientes, citas y consultas solicitadas.');
    const consultationIds=consultationMap;
    let ri=0;
    for(const x of recipeRows){const idx=ri++,p=patientIds.get(clean(x.historia)); if(!p||!date(x.fecha)||!clean(x.nombre)) continue; const legacyId=`recipe-${idx}`, when=date(x.fecha); const con=consultationIds.get(`${p}|${when}`)||null; const num=clean(x.nrorecipe)||legacyId; const rxId=stableUuid(legacyId); await client.query(`insert into public.prescriptions(id,clinic_id,patient_id,consultation_id,professional_id,prescription_number,issued_at,status,notes,legacy_id,created_at,updated_at) values($1,$2,$3,$4,$5,$6,$7,'emitida',$8,$9,now(),now()) on conflict(id) do update set consultation_id=excluded.consultation_id,issued_at=excluded.issued_at,notes=excluded.notes,updated_at=now()`,[rxId,cl,p,con,professional.id,num,when,clean(x.coddoc),legacyId]); const itemLegacy=`recipe-item-${idx}`; await client.query(`insert into public.prescription_items(id,prescription_id,medication_name,presentation,dose,frequency,quantity,instructions,sort_order,legacy_id,created_at,updated_at) values($1,$2,$3,$4,null,nullif($5,''),$6,$7,0,$8,now(),now()) on conflict(id) do update set medication_name=excluded.medication_name,presentation=excluded.presentation,frequency=excluded.frequency,quantity=excluded.quantity,instructions=excluded.instructions,updated_at=now()`,[stableUuid(itemLegacy),rxId,clean(x.nombre),clean(x.present),clean(x.indicacion)||'',Number(x.cantidad)||null,clean(x.indicacion),itemLegacy]);}
    const tables=['patients','appointments','consultations','patient_history','cie10_codes','consultation_diagnoses','prescriptions','prescription_items'];
    for(const t of tables) {const exists=await client.query('select to_regclass($1) as relation',[`public.${t}`]);counts[t]=exists.rows[0].relation?Number((await client.query(`select count(*)::int n from public.${t}${t==='cie10_codes'?'':' where '+(t==='patient_history'?'patient_id in (select id from public.patients where clinic_id=$1)':t==='prescription_items'?'prescription_id in (select id from public.prescriptions where clinic_id=$1)':'clinic_id=$1')}`,t==='cie10_codes'?[]:[cl])).rows[0].n):'tabla no creada en Data Connect';}
    const importedRows={patients:patientCopyRows.length,appointments:appointmentCopyRows.length,consultations:consultationCopyRows.length};
    const newRows={};
    for(const t of ['patients','appointments','consultations']) newRows[t]=Math.max(0,Number(counts[t])-beforeCounts[t]);
    const updatedRows={patients:patientUpdates,appointments:Math.max(0,importedRows.appointments-newRows.appointments),consultations:Math.max(0,importedRows.consultations-newRows.consultations)};
    runSummary={newRows,updatedRows,importedRows,patientInserts};
    await client.query('commit');
  } catch(e) {
    console.error(`Error en migración (${e.code||'sin código'}): ${e.message}`);
    try { await client.query('rollback'); } catch(rollbackError) { console.error(`Rollback: ${rollbackError.code||''} ${rollbackError.message}`); }
    throw e;
  } finally { client.release(); }
  console.log(`Resumen UPSERT: ${runSummary.patientInserts} pacientes nuevos, ${runSummary.updatedRows.patients} pacientes actualizados; ${runSummary.newRows.appointments} citas nuevas, ${runSummary.updatedRows.appointments} citas actualizadas; ${runSummary.newRows.consultations} consultas nuevas, ${runSummary.updatedRows.consultations} consultas actualizadas.`);
  console.log('Conteo final en PostgreSQL/Data Connect:'); for(const [t,n] of Object.entries(counts)) if(t!=='dump') console.log(`${t}: ${n}`);
} finally { await pool.end(); connector?.close(); }
