import type { PrintTemplateType } from '../types';
import { openClinicalPrintWindow, renderClinicalTextPrint } from './prescription-print';

export function printConsultation(input: {
  clinicName: string;
  patientName: string;
  recordNumber: string;
  professionalName: string;
  consultedAt: string;
  nextVisitAt?: string | null;
  timezone: string;
  evolutionText: string;
  studiesText: string;
  prescriptionText: string;
  referralSpecialty?: string | null;
  referralNote?: string | null;
  referralsList?: Array<{ id?: string; specialty?: string; note?: string }>;
  logoUrl?: string;
  templateType?: PrintTemplateType;
  specialtiesMultiline?: string | null;
}) {
  const target = openClinicalPrintWindow();
  if (!target) return false;

  const sections: Array<{ title: string; content: string }> = [
    { title: 'Evolución / Nota médica', content: input.evolutionText },
    { title: 'Estudios clínicos', content: input.studiesText },
    { title: 'Receta de medicamentos', content: input.prescriptionText }
  ];

  if (Array.isArray(input.referralsList) && input.referralsList.length > 0) {
    const validRefs = input.referralsList.filter((r) => (r.specialty && r.specialty.trim()) || (r.note && r.note.trim()));
    if (validRefs.length > 0) {
      const refContent = validRefs
        .map((r, idx) => {
          const lines: string[] = [];
          if (validRefs.length > 1) {
            lines.push(`Referencia Médica #${idx + 1}:`);
          }
          if (r.specialty && r.specialty.trim()) {
            lines.push(`Especialidad / Médico al que se refiere: ${r.specialty.trim()}`);
          }
          if (r.note && r.note.trim()) {
            lines.push(r.note.trim());
          }
          return lines.join('\n');
        })
        .join('\n\n');
      sections.push({ title: 'Referencia médica / Interconsulta', content: refContent });
    }
  } else if ((input.referralSpecialty && input.referralSpecialty.trim()) || (input.referralNote && input.referralNote.trim())) {
    const refContent = [
      input.referralSpecialty?.trim() && `Especialidad / Médico al que se refiere: ${input.referralSpecialty.trim()}`,
      input.referralNote?.trim()
    ].filter(Boolean).join('\n\n');
    sections.push({ title: 'Referencia médica / Interconsulta', content: refContent });
  }

  renderClinicalTextPrint(target, {
    clinicName: input.clinicName,
    professionalName: input.professionalName,
    patientName: input.patientName,
    consultedAt: input.consultedAt,
    timezone: input.timezone,
    nextVisitAt: input.nextVisitAt,
    sectionTitle: 'Consulta completa',
    logoUrl: input.logoUrl,
    templateType: input.templateType,
    specialtiesMultiline: input.specialtiesMultiline,
    sections
  });
  return true;
}
