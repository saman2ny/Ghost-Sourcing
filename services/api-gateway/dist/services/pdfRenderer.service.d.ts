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
}): string;
export declare function renderHtmlToPdfBuffer(html: string, jobId: string): Promise<Buffer>;
