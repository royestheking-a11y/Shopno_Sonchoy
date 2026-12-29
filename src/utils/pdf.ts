// The PDF library is large, so it is only downloaded when someone asks for a PDF.
import type * as Pdf from './pdfGenerator';
import type * as Reports from './reportGenerators';

const pdf = () => import('./pdfGenerator');
const reports = () => import('./reportGenerators');

type Args<T extends (...args: any[]) => unknown> = Parameters<T>;

export const generateDashboardReport = async (...args: Args<typeof Pdf.generateDashboardReport>) => (await pdf()).generateDashboardReport(...args);
export const generateMembersReport = async (...args: Args<typeof Pdf.generateMembersReport>) => (await pdf()).generateMembersReport(...args);
export const generateDepositsReport = async (...args: Args<typeof Pdf.generateDepositsReport>) => (await pdf()).generateDepositsReport(...args);
export const generateWithdrawalExpenseReport = async (...args: Args<typeof Pdf.generateWithdrawalExpenseReport>) => (await pdf()).generateWithdrawalExpenseReport(...args);

export const generateMemberReportPDF = async (...args: Args<typeof Reports.generateMemberReportPDF>) => (await reports()).generateMemberReportPDF(...args);
export const generateCollectionReportPDF = async (...args: Args<typeof Reports.generateCollectionReportPDF>) => (await reports()).generateCollectionReportPDF(...args);
export const generateLoanReportPDF = async (...args: Args<typeof Reports.generateLoanReportPDF>) => (await reports()).generateLoanReportPDF(...args);
export const generateAuditReportPDF = async (...args: Args<typeof Reports.generateAuditReportPDF>) => (await reports()).generateAuditReportPDF(...args);
