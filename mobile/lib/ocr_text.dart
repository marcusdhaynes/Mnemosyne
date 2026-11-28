const maxOcrCharacters=64000;
String cleanOcrText(String input){
  final cleaned=input.replaceAll(RegExp(r'[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]'),'').replaceAll('\r\n','\n').replaceAll('\r','\n').trim();
  // Limit Unicode scalars without splitting surrogate pairs.
  return String.fromCharCodes(cleaned.runes.take(maxOcrCharacters));
}
String searchableOcrText(String text)=>cleanOcrText(text).toLowerCase().replaceAll(RegExp(r'\s+'),' ');
String documentKind(String text){
  final s=searchableOcrText(text);
  if(s.isEmpty)return 'empty';
  bool has(String pattern)=>RegExp(pattern,caseSensitive:false).hasMatch(s);
  if(has(r'\b(invoice|faktur|facture|rechnung)\b')&&has(r'\b(total|amount|due|tax|subtotal|jumlah|betrag)\b'))return 'invoice';
  if(has(r'\b(receipt|struk|kuitansi|nota|reçu|quittung)\b')||has(r'\b(subtotal|tax|vat|ppn)\b')&&has(r'\b(total|paid|cash|change|jumlah)\b'))return 'receipt';
  if(s.length>=120||text.split('\n').where((v)=>v.trim().isNotEmpty).length>=5)return 'document';
  return 'text';
}
