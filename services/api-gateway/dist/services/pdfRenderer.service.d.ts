export type CvTemplateId = 'modern-tech' | 'classic-ats' | 'executive-minimal' | 'two-column' | 'clean-emerald' | 'compact-grid';
export declare function renderCvHtml(params: {
    fullName: string;
    email: string;
    location: string;
    headline: string;
    summary: string;
    skills: string[];
    projects: Array<{
        title: string;
        bullets: string[];
    }>;
    template?: CvTemplateId;
}): string;
export declare function swapCvTemplateStyle(existingHtml: string, template?: CvTemplateId): string;
export declare function renderHtmlToPdfBuffer(html: string, jobId: string): Promise<Buffer>;
