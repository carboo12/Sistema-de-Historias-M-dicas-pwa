import type { Consultation, PrintTemplateType } from '../types';
import { formatDate, formatDateOnly } from './format';
import { normalizePrintTemplate, OFFICIAL_DOCTOR_NAME } from './print-template';

const OFFICIAL_DOCTOR = OFFICIAL_DOCTOR_NAME;

export function openClinicalPrintWindow() {
  const target = window.open('', '_blank', 'width=900,height=900');
  if (target) target.opener = null;
  return target;
}

export const openPrescriptionPrintWindow = openClinicalPrintWindow;

export interface ClinicalTextPrintInput {
  clinicName?: string;
  professionalName?: string;
  specialtyName?: string | null;
  patientName: string;
  consultedAt: string;
  nextVisitAt?: string | null;
  timezone?: string;
  sectionTitle: string;
  content?: string;
  sections?: Array<{ title: string; content: string }>;
  logoUrl?: string;
  templateType?: PrintTemplateType;
  specialtiesMultiline?: string | null;
}

export interface EvolutionPrintInput {
  clinicName?: string;
  professionalName?: string;
  specialtyName?: string | null;
  patientName: string;
  consultedAt: string;
  nextVisitAt?: string | null;
  timezone?: string;
  evolutionText: string;
  logoUrl?: string;
  templateType?: PrintTemplateType;
  specialtiesMultiline?: string | null;
}

export interface PrescriptionPrintInput {
  clinicName: string;
  patientName: string;
  recordNumber: string;
  consultedAt: string;
  professionalName: string;
  items: NonNullable<Consultation['prescriptionItems']>;
  legacyText?: string;
  patientDocument?: string | null;
  patientBirthDate?: string | null;
  timezone?: string;
  logoUrl?: string;
  nextVisitAt?: string | null;
  templateType?: PrintTemplateType;
  specialtiesMultiline?: string | null;
}

export interface ReferralPrintInput {
  clinicName?: string;
  professionalName?: string;
  specialtyName?: string | null;
  patientName: string;
  consultedAt: string;
  specialty?: string | null;
  note: string;
  nextVisitAt?: string | null;
  timezone?: string;
  logoUrl?: string;
  templateType?: PrintTemplateType;
  specialtiesMultiline?: string | null;
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function formatParagraphs(text?: string | null): string {
  const trimmed = text?.trim() || '';
  if (!trimmed) return '<p class="paragraph">Sin información registrada.</p>';
  const rawParagraphs = trimmed.split(/\n\s*\n/);
  return rawParagraphs
    .map((p) => `<p class="paragraph">${escapeHtml(p.trim())}</p>`)
    .join('');
}

function hasContent(item: NonNullable<Consultation['prescriptionItems']>[number]) {
  return [item.medication, item.presentation, item.dose, item.frequency, item.route, item.duration, item.quantity, item.instructions]
    .some((value) => Boolean(value && value.trim()));
}

export function renderClinicalTextPrint(target: Window, input: ClinicalTextPrintInput) {
  const doc = target.document;
  const timezone = input.timezone ?? 'America/Managua';
  const patientName = escapeHtml(input.patientName);
  const date = escapeHtml(formatDate(input.consultedAt, timezone, {
    day: '2-digit', month: 'long', year: 'numeric'
  }));
  const nextVisit = input.nextVisitAt
    ? escapeHtml(formatDateOnly(input.nextVisitAt))
    : '__________';
  const logoUrl = escapeHtml(input.logoUrl ?? `${window.location.origin}/logo-orthospine.png`);

  const templateKind = normalizePrintTemplate(input.templateType, input.professionalName);
  const isOfficial = templateKind === 'PRINCIPAL_DRX';
  const isInstitutional = templateKind === 'ORTHO_SPINE_GENERICA';
  const isPersonalized = templateKind === 'MEDICO_PERSONALIZADO';
  const doctorName = isOfficial ? OFFICIAL_DOCTOR : (input.professionalName?.trim() || 'Médico Tratante');
  const doctorSpecialty = input.specialtyName?.trim() || 'Médico Especialista';
  const rawClinicName = input.clinicName?.trim() || '';
  const clinicName =
    !rawClinicName || rawClinicName.toLowerCase() === 'clínica' || rawClinicName.toLowerCase() === 'clinica'
      ? 'ORTHO SPINE CENTER'
      : rawClinicName;
  const watermarkUrl = isOfficial ? `${window.location.origin}/drx9000-watermark.png` : '';

  const genericSpecialties = (input.specialtiesMultiline || input.specialtyName || '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  const headerDoctorHtml = isOfficial
    ? `<h1 class="doctor-name">${OFFICIAL_DOCTOR}</h1>
       <p class="specialty">Cirujano de Columna Vertebral<br>Ortopedista y Traumatólogo</p>
       <p class="subspecialty">Cirugía Mínimamente Invasiva de Columna / Alta Especialidad en Cirugía de Columna Vertebral</p>
       <p class="training">(INR / MÉXICO, STANFORD UNIVERSITY, / UMASS MEMORIAL MEDICAL CENTER, USA)</p>`
    : isPersonalized
      ? `<h1 class="doctor-name">${escapeHtml(doctorName)}</h1>
       ${genericSpecialties.length > 0 ? genericSpecialties.map((spec) => `<p class="specialty">${escapeHtml(spec)}</p>`).join('') : `<p class="specialty">${escapeHtml(doctorSpecialty)}</p>`}`
      : '';

  const signatureHtml = isInstitutional
    ? `<div class="signature-space"></div>
       <div class="signature-line">
         <p class="signature-label">Firma y sello del médico</p>
       </div>`
    : isOfficial
      ? `<div class="signature-space"></div>
       <div class="signature-line">
         <p class="signature-label">Firma y sello del médico</p>
         <p class="signature-name">${OFFICIAL_DOCTOR}</p>
       </div>`
      : `<div class="signature-space"></div>
       <div class="signature-line">
         <p class="signature-label">Firma y sello del médico</p>
         <p class="signature-name">${escapeHtml(doctorName)}</p>
         ${genericSpecialties[0] ? `<p class="signature-spec">${escapeHtml(genericSpecialties[0])}</p>` : `<p class="signature-spec">${escapeHtml(doctorSpecialty)}</p>`}
       </div>`;

  const contactHtml = `<div class="next-visit"><span class="next-label">Próxima cita:</span><span class="next-value">${nextVisit}</span></div>
       <p>Dirección: Semáforos de Plaza el Sol 1c. al Sur y 1 c. abajo, Los Robles.</p>
       <p>Managua - Nicaragua. Tels.: 22524048 • 85464804</p>
       <p>www.orthospinecenternicaragua.com</p>
       <p>clinica@orthospinecenternicaragua.com</p>`;

  const content = input.sections?.length
    ? input.sections
        .map(
          (section) =>
            `<section class="clinical-section"><h2>${escapeHtml(section.title)}</h2><div class="content">${formatParagraphs(section.content)}</div></section>`
        )
        .join('')
    : `<div class="content">${formatParagraphs(input.content)}</div>`;

  doc.open();
  doc.write(`<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(input.sectionTitle)} · ${patientName}</title>
<style>
  @page { size: letter; margin: 10mm 12mm; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; height: auto; min-height: 100%; background: #fff; }
  body {
    color: #252525;
    font-family: Arial, Helvetica, sans-serif;
    font-size: 10.5pt;
    line-height: 1.45;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .sheet {
    min-height: 250mm;
    height: auto;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    page-break-inside: auto;
    break-inside: auto;
  }
  .header {
    display: grid;
    grid-template-columns: 42mm 1fr;
    align-items: center;
    gap: 7mm;
    min-height: 38mm;
    break-inside: avoid;
    page-break-inside: avoid;
  }
  .header.header-institutional {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    text-align: center;
    min-height: 34mm;
    border-bottom: .25mm solid #cbd5e1;
    padding-bottom: 3mm;
  }
  .header.header-institutional .logo { width: 56mm; }
  .institutional-name {
    color: #333;
    font-size: 10pt;
    font-weight: 700;
    letter-spacing: .12em;
    margin: 2.5mm 0 0;
    text-transform: uppercase;
  }
  .logo { display: block; width: 42mm; height: auto; object-fit: contain; }
  .doctor { text-align: center; }
  .doctor-generic { width: 100%; text-align: center; }
  .doctor-name {
    color: #222;
    font-family: "Segoe Script", "Brush Script MT", "URW Chancery L", cursive;
    font-size: 19pt;
    font-style: italic;
    font-weight: 600;
    line-height: 1.2;
    margin: 0 0 1.5mm;
  }
  .specialty { font-size: 9pt; font-weight: 700; line-height: 1.25; margin: 0; }
  .subspecialty { font-size: 8pt; line-height: 1.25; margin: 2mm 0 0; color: #444; }
  .training { font-size: 7.2pt; line-height: 1.2; margin: .5mm 0 0; }
  .patient-row {
    align-items: baseline;
    border-bottom: .35mm solid #444;
    display: grid;
    grid-template-columns: 1fr 47mm;
    gap: 5mm;
    margin-top: 5mm;
    min-height: 10mm;
    padding-bottom: 1.5mm;
    break-inside: avoid;
    page-break-inside: avoid;
  }
  .patient-field, .date-field { display: flex; align-items: baseline; gap: 2mm; min-width: 0; }
  .field-label { flex: none; font-size: 8.5pt; font-weight: 600; }
  .field-value { font-size: 9.5pt; font-weight: 600; overflow-wrap: anywhere; }
  .main {
    flex: 1;
    height: auto;
    min-height: 110mm;
    padding: 6mm 2mm;
    overflow: visible;
    break-inside: auto;
    page-break-inside: auto;
    ${watermarkUrl ? `background-image: url("${escapeHtml(watermarkUrl)}"); background-position: center 30%; background-repeat: no-repeat; background-size: 140mm auto;` : ''}
  }
  .section-title {
    color: #555;
    font-size: 8.5pt;
    font-weight: 700;
    letter-spacing: .08em;
    margin: 0 0 3mm;
    text-transform: uppercase;
    break-after: avoid;
    page-break-after: avoid;
  }
  .content {
    font-size: 10.5pt;
    line-height: 1.5;
    min-height: 50mm;
    overflow-wrap: anywhere;
    overflow: visible;
    height: auto;
  }
  .content p, .paragraph {
    margin: 0 0 3.5mm;
    white-space: pre-wrap;
    break-inside: avoid;
    page-break-inside: avoid;
  }
  .clinical-section {
    margin: 0 0 6mm;
    break-inside: auto;
    page-break-inside: auto;
  }
  .clinical-section h2 {
    border-bottom: .25mm solid #bbb;
    color: #555;
    font-size: 8.5pt;
    letter-spacing: .06em;
    margin: 0 0 2.5mm;
    padding-bottom: 1.5mm;
    text-transform: uppercase;
    break-after: avoid;
    page-break-after: avoid;
  }
  .clinical-section .content { min-height: 0; }
  .print-footer {
    align-items: flex-end;
    display: grid;
    grid-template-columns: 1fr 72mm;
    gap: 8mm;
    margin-top: auto;
    padding-top: 6mm;
    min-height: 30mm;
    break-inside: avoid;
    page-break-inside: avoid;
  }
  .contact { font-size: 8pt; line-height: 1.3; }
  .next-visit { align-items: baseline; display: flex; gap: 2mm; margin-bottom: 2mm; }
  .next-label { font-weight: 600; }
  .next-value { border-bottom: .3mm solid #555; flex: 1; min-height: 5mm; padding-left: 1mm; }
  .contact p { margin: .5mm 0; }
  .signature { padding-bottom: 1mm; text-align: center; break-inside: avoid; page-break-inside: avoid; }
  .signature-space { height: 18mm; }
  .signature-line { border-top: .35mm solid #444; padding-top: 2mm; break-inside: avoid; page-break-inside: avoid; }
  .signature-label {
    font-size: 7.5pt;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: #666;
    margin: 0 0 1mm;
  }
  .signature-name {
    font-family: "Segoe Script", "Brush Script MT", "URW Chancery L", cursive;
    font-size: 11.5pt;
    font-style: italic;
    margin: 0;
  }
  .signature-name-generic {
    font-family: Arial, Helvetica, sans-serif;
    font-size: 10pt;
    font-weight: 700;
    font-style: normal;
    color: #222;
  }
  .signature-spec {
    font-size: 8pt;
    color: #555;
    margin: 1mm 0 0;
  }
  @media print {
    @page { size: letter; margin: 8mm 10mm; }
    html, body {
      height: auto;
      min-height: 100%;
      margin: 0;
      padding: 0;
      overflow: visible;
    }
    .sheet {
      display: block;
      height: auto;
      min-height: 0;
      max-height: none !important;
      overflow: visible !important;
      page-break-inside: auto !important;
      break-inside: auto !important;
    }
    .header, .patient-row {
      page-break-inside: avoid;
      break-inside: avoid;
    }
    .main {
      height: auto !important;
      max-height: none !important;
      overflow: visible !important;
      page-break-inside: auto !important;
      break-inside: auto !important;
    }
    .content {
      height: auto !important;
      max-height: none !important;
      overflow: visible !important;
    }
    .content p, .paragraph {
      page-break-inside: avoid;
      break-inside: avoid;
    }
    .clinical-section h2 {
      page-break-after: avoid;
      break-after: avoid;
    }
    .print-footer {
      page-break-inside: avoid !important;
      break-inside: avoid !important;
      margin-top: 8mm;
    }
  }
</style>
</head>
<body>
  <article class="sheet">
    <header class="header ${isInstitutional ? 'header-institutional' : ''}">
      <img class="logo" src="${logoUrl}" alt="${escapeHtml(clinicName)}">
      ${isInstitutional
        ? `<p class="institutional-name">${escapeHtml(clinicName)}</p>`
        : `<div class="doctor">${headerDoctorHtml}</div>`}
    </header>

    <section class="patient-row" aria-label="Datos del paciente">
      <div class="patient-field"><span class="field-label">Paciente:</span><span class="field-value">${patientName}</span></div>
      <div class="date-field"><span class="field-label">Fecha:</span><span class="field-value">${date}</span></div>
    </section>

    <main class="main">
      ${input.sections?.length ? content : `<h2 class="section-title">${escapeHtml(input.sectionTitle)}</h2>${content}`}
    </main>

    <footer class="print-footer">
      <div class="contact">
        ${contactHtml}
      </div>
      <div class="signature">
        ${signatureHtml}
      </div>
    </footer>
  </article>
</body>
</html>`);

  doc.close();
  let printed = false;
  const printWhenReady = () => {
    if (printed) return;
    printed = true;
    target.focus();
    target.print();
  };
  const logo = doc.querySelector<HTMLImageElement>('.logo');
  if (logo && !logo.complete) {
    logo.addEventListener('load', printWhenReady, { once: true });
    logo.addEventListener('error', printWhenReady, { once: true });
    window.setTimeout(printWhenReady, 1200);
  } else {
    window.setTimeout(printWhenReady, 200);
  }
}

export function renderEvolutionPrint(target: Window, input: EvolutionPrintInput) {
  renderClinicalTextPrint(target, {
    clinicName: input.clinicName,
    professionalName: input.professionalName,
    specialtyName: input.specialtyName,
    patientName: input.patientName,
    consultedAt: input.consultedAt,
    nextVisitAt: input.nextVisitAt,
    timezone: input.timezone,
    sectionTitle: 'Evolución / Nota médica',
    content: input.evolutionText?.trim() || 'Sin nota médica registrada.',
    logoUrl: input.logoUrl,
    templateType: input.templateType,
    specialtiesMultiline: input.specialtiesMultiline
  });
}

export function renderPrescriptionPrint(target: Window, input: PrescriptionPrintInput) {
  const itemsText = input.items.filter(hasContent).map((item) => [
    item.medication,
    item.presentation && `Presentación: ${item.presentation}`,
    item.dose && `Dosis: ${item.dose}`,
    item.frequency && `Frecuencia: ${item.frequency}`,
    item.route && `Vía: ${item.route}`,
    item.duration && `Duración: ${item.duration}`,
    item.quantity && `Cantidad: ${item.quantity}`,
    item.instructions && `Indicaciones: ${item.instructions}`
  ].filter(Boolean).join('\n')).join('\n\n');

  renderClinicalTextPrint(target, {
    clinicName: input.clinicName,
    professionalName: input.professionalName,
    patientName: input.patientName,
    consultedAt: input.consultedAt,
    nextVisitAt: input.nextVisitAt,
    timezone: input.timezone,
    sectionTitle: 'Receta médica',
    content: input.legacyText?.trim() || itemsText,
    logoUrl: input.logoUrl,
    templateType: input.templateType,
    specialtiesMultiline: input.specialtiesMultiline
  });
}

export function renderReferralPrint(target: Window, input: ReferralPrintInput) {
  const specialtyLine = input.specialty?.trim()
    ? `Especialidad / Médico al que se refiere: ${input.specialty.trim()}`
    : '';
  const noteContent = input.note?.trim() || 'Sin motivo de referencia registrado.';
  const content = specialtyLine ? `${specialtyLine}\n\n${noteContent}` : noteContent;

  renderClinicalTextPrint(target, {
    clinicName: input.clinicName,
    professionalName: input.professionalName,
    specialtyName: input.specialtyName,
    patientName: input.patientName,
    consultedAt: input.consultedAt,
    nextVisitAt: input.nextVisitAt,
    timezone: input.timezone,
    sectionTitle: 'Referencia médica / Interconsulta',
    content,
    logoUrl: input.logoUrl,
    templateType: input.templateType,
    specialtiesMultiline: input.specialtiesMultiline
  });
}
