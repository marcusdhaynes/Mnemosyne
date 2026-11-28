import 'package:flutter_test/flutter_test.dart';
import 'package:iris/content_labels.dart';
void main(){
  test('classifies filename and geometry without claiming visual document certainty',(){
    final labels=metadataLabels('Receipt_2024.png',{'width':6000,'height':2000,'latitude':1.0,'longitude':2.0});
    expect(labels.keys,containsAll(['possible document','landscape orientation','wide image','high resolution','geotagged']));
    expect(metadataLabels('Screenshot_1.png',{}),contains('screenshot'));
    expect(metadataLabels('holiday.jpg',{}),isEmpty);
  });
  test('normalizes model labels and rejects invalid scores and weak predictions',(){
    final result=sanitizeLabels({' Animal ':0.8,'animal':0.9,'weak':0.4,'invalid':double.nan,'out of range':1.1,'':0.9});
    expect(result,{'animal':0.9});
  });
  test('limits model output deterministically',(){
    final input={for(var i=0;i<30;i++)'label $i':0.9};
    expect(sanitizeLabels(input),hasLength(20));
    expect(sanitizeLabels(input,limit:2).keys.toList(),['label 0','label 1']);
  });
}
