"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.extractCvText = extractCvText;
const pdf_parse_1 = __importDefault(require("pdf-parse"));
const mammoth_1 = __importDefault(require("mammoth"));
async function extractCvText(buffer, originalName, mimeType) {
    const lower = originalName.toLowerCase();
    if (lower.endsWith('.pdf') || mimeType === 'application/pdf') {
        const parsed = await (0, pdf_parse_1.default)(buffer);
        return parsed.text.trim();
    }
    if (lower.endsWith('.docx') ||
        mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
        const result = await mammoth_1.default.extractRawText({ buffer });
        return result.value.trim();
    }
    return buffer.toString('utf8').trim();
}
//# sourceMappingURL=cvParser.service.js.map