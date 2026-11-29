//File này đóng vai trò định nghĩa cấu trúc dữ liệu dùng chung giữa Dictionary Service, AI Core, API Routes và giao diện Admin.

//ngôn ngữ được hỗ trợ
export type ReadingLanguage = "en" | "fr";
//các thành phần cần có trong tri thức từ vựng
export type VocabularyField =
  | "meaningVi"
  | "partOfSpeechVi"
  | "ipa"
  | "example"
  | "audio";
//nguồn cung dữ liệu cho từng trường
export type VocabularyFieldSource =
  | "dictionary"
  | "ai"
  | "manual"
  | "browser-tts"
  | "piper-tts" //Home Server
  | "espeak-ng"; //Home Server
//theo dõi nguồn của từng thành phần tri thức
export type VocabularyFieldSources = Partial<
  Record<VocabularyField, VocabularyFieldSource>
>;
//công nghệ được sử dụng để phát âm
export type PronunciationProvider =
  | "dictionary"
  | "browser-tts"
  | "piper-tts";
//cấu trúc định nghĩa từ vựng
export type VocabularyDefinition = {
  language: ReadingLanguage;
  meaningVi: string;
  partOfSpeechVi: string;
  ipa: string;
  accent: string;
  audioUrl: string;
  example?: string;
  sourceUrl: string;
  //công nghệ phát âm
  audioProvider?: PronunciationProvider;
  fieldSources?: VocabularyFieldSources;
};
//kết quả kiểm tra mức độ đầy đủ của tri thức
export type VocabularyCompleteness = {
  isComplete: boolean;
  availableFields: VocabularyField[];
  missingFields: VocabularyField[]
}
//liên kết từ vựng với từng vị trí
export type VocabularyAnnotation = {
  wordIndex: number;
  surfaceText: string;
  definition: VocabularyDefinition;
};
//đề xuất từ vựng và nguồn tri thức
export type VocabularySuggestion = {
  lemma: string;
  definition: VocabularyDefinition;
  aiProvider?: "groq" | "gemini" | "openai";
  aiModel?: string;
  source: "dictionary" | "ai" | "approved";
  //những trường còn thiếu
  missingFields?: VocabularyField[];
};
//trạng thái xử lý cho từng thư mục
export type VocabularyReviewStatus =
  | "unprocessed"
  | "dictionary_available"
  | "pending"
  | "approved"
  | "error";
//kỹ thuật Discriminated Union trong typeScript
export type VocabularyAnalysisResult = | {
  status: "dictionary_available";
  source: "dictionary";
  sourceUrl: string;
  completeness?: VocabularyCompleteness;
}
  | {
    status: "pending"
    suggestion: VocabularySuggestion;
    completeness?: VocabularyCompleteness;
  }
  | {
    status: "approved"
    suggestion: VocabularySuggestion;
    completeness?: VocabularyCompleteness;
  }
  | {
    status: "error"
    message: string;
  }