// Run in mongosh after selecting the database used by the Next.js application.
db.knowledge_entries.createIndex(
  { kind: 1, language: 1, termNormalized: 1, _id: 1 },
  { name: "knowledge_kind_language_term" },
);
db.knowledge_entries.createIndex(
  { kind: 1, termNormalized: 1, _id: 1 },
  { name: "knowledge_kind_term" },
);
