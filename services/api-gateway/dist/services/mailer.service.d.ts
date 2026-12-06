import { AppEnv, ModuleName } from '@autoshortlist/shared-core';
export declare class MailerService {
    private readonly env;
    private readonly transporter;
    constructor(env: AppEnv);
    sendWelcomeCredentials(params: {
        to: string;
        fullName: string;
        tempPassword: string;
        grantedModules: ModuleName[];
        grantedRegions: string[];
    }): Promise<{
        sent: boolean;
        error?: string;
    }>;
    sendApplicationReceipt(params: {
        to: string;
        candidateName: string;
        jobTitle: string;
        companyName: string;
        jobUrl: string;
        jdText: string;
        fitScore: number;
        pdfBuffer: Buffer;
        filename: string;
    }): Promise<void>;
}
