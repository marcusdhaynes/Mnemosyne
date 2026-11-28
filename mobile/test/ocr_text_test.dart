import 'package:flutter_test/flutter_test.dart';
import 'package:iris/ocr_text.dart';
import 'package:iris/ocr_engine.dart';
void main(){
  test('normalizes whitespace and control characters for search',(){
    expect(searchableOcrText('  Invoice\r\nTotal\u0000  250 '),'invoice total 250');
    expect(cleanOcrText('a\r\nb\rc'),'a\nb\nc');
  });
  test('document inference distinguishes receipt, invoice and ordinary text',(){
    expect(documentKind('Faktur 01\nJumlah 250'),'invoice');
    expect(documentKind('Kuitansi 02\nTotal 250'),'receipt');
    expect(documentKind('a\nb\nc\nd\ne'),'document');
    expect(documentKind('Holiday'),'text');
    expect(documentKind('  '),'empty');
  });
  test('bounds Unicode safely and rejects unsafe language arguments',(){
    final emoji=List.filled(maxOcrCharacters+1,'😀').join();
    expect(cleanOcrText(emoji).runes.length,maxOcrCharacters);
    expect(validOcrLanguages('eng+ind+ara'),true);
    expect(validOcrLanguages('--help'),false);
    expect(validOcrLanguages('eng;command'),false);
  });
}
