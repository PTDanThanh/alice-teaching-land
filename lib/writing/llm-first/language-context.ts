// Conservative diagnostics only; never change assignment language.
const markers = {en:new Set(['the','and','with','from','this','that','they','have','would','were','their','which','because','she','you','your']),fr:new Set(['les','des','une','avec','dans','nous','vous','elles','sont','avait','cette','pour','mais','que','leurs','elle','est'])};
export function inspectLanguageContext(text:string, expected:'en'|'fr') {
 const words=text.normalize('NFC').toLowerCase().match(/\p{L}+/gu)??[];
 const unique=new Set(words);
 const en=[...unique].filter(w=>markers.en.has(w)).length, fr=[...unique].filter(w=>markers.fr.has(w)).length;
 const detected=words.length>=8&&en>=4&&fr===0?'en':words.length>=8&&fr>=4&&en===0?'fr':'unknown';
 return {expected,detected,status:detected==='unknown'?'uncertain':detected===expected?'match':'suspected_mismatch',enMarkers:en,frMarkers:fr};
}
