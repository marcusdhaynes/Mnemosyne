import 'timeline.dart';
/// Search grammar: unqualified words/quoted phrases use the normal catalog
/// fields. Recognized structured filters are ANDed with the current view.
class SearchSpec {
  final List<String> terms;
  final Map<String,String> filters;
  const SearchSpec(this.terms,this.filters);
  factory SearchSpec.parse(String input){
    final terms=<String>[],filters=<String,String>{};
    final tokens=RegExp(r'"([^"]+)"|[^\s]+').allMatches(input);
    for(final match in tokens.take(24)){
      final token=match.group(1)??match.group(0)!;
      final colon=token.indexOf(':');
      if(match.group(1)==null&&colon>0){
        final key=token.substring(0,colon).toLowerCase(),value=token.substring(colon+1).toLowerCase();
        final valid=key=='type'&&['photo','video'].contains(value)
          ||key=='year'&&RegExp(r'^\d{4}$').hasMatch(value)
          ||key=='month'&&validTimelineMonth(value)
          ||['date','after','before'].contains(key)&&validTimelineDate(value)
          ||key=='gps'&&['true','false'].contains(value)
          ||key=='favorite'&&['true','false'].contains(value)
          ||key=='ocr'&&['text','document','invoice','receipt'].contains(value)
          ||key=='duration'&&['short','long','unknown'].contains(value);
        if(valid){filters[key]=value;continue;}
      }
      if(token.isNotEmpty&&terms.length<12)terms.add(token);
    }
    return SearchSpec(terms,filters);
  }
  /// The optional trigram index is a candidate accelerator only. Restrict it
  /// to plain ASCII terms; the exact predicates still decide every match.
  List<String> get indexedTerms=>terms.where((t)=>RegExp(r'^[A-Za-z0-9]{3,}$').hasMatch(t)).toList();
  String get ftsQuery=>indexedTerms.map((t)=>'"'+t.toLowerCase()+'"').join(' AND ');
}
class SearchCursor {
  final String time,id;
  const SearchCursor(this.time,this.id);
}
