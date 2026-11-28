import 'package:flutter_test/flutter_test.dart';
import 'package:iris/search_spec.dart';
void main(){
  test('parses phrases and combines structured filters',(){
    final spec=SearchSpec.parse('type:video year:2024 favorite:true duration:short "family trip" Canon');
    expect(spec.filters,{'type':'video','year':'2024','favorite':'true','duration':'short'});
    expect(spec.terms,['family trip','Canon']);
    expect(spec.ftsQuery,'"canon"');
  });
  test('unrecognized or invalid filters remain literal terms',(){
    final spec=SearchSpec.parse('type:invalid unknown:value year:abc x');
    expect(spec.filters,isEmpty);
    expect(spec.terms,['type:invalid','unknown:value','year:abc','x']);
    expect(spec.ftsQuery,isEmpty);
  });
  test('index terms exclude punctuation, short words and non-ASCII text',(){
    final spec=SearchSpec.parse('abc ab invoice-001 café مرحبا "foo bar"');
    expect(spec.indexedTerms,['abc']);
    expect(spec.terms,hasLength(6));
  });
}
