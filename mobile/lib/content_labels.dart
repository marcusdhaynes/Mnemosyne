import 'dart:io';
import 'package:google_mlkit_image_labeling/google_mlkit_image_labeling.dart';

const rulesSource='rules-v1';
const modelSource='mlkit-base-v1';
bool get contentModelSupported=>Platform.isAndroid||Platform.isIOS;

String canonicalLabel(String raw)=>raw.trim().toLowerCase().replaceAll(RegExp(r'\s+'),' ');
bool validContentLabel(String label)=>label.isNotEmpty&&label.length<=80&&!RegExp(r'[\x00-\x1f\x7f]').hasMatch(label);

Map<String,double> metadataLabels(String name,Map<String,Object?> metadata){
  final labels=<String,double>{};
  final lower=name.toLowerCase();
  if(metadata['screenshot']==1||RegExp(r'(^|[^a-z])screen[ _-]?(shot|capture)([^a-z]|$)').hasMatch(lower))labels['screenshot']=1;
  if(RegExp(r'(^|[^a-z])(receipt|invoice|document|scan|passport|certificate)([^a-z]|$)').hasMatch(lower))labels['possible document']=1;
  final w=metadata['width'],h=metadata['height'];
  if(w is num&&h is num&&w>0&&h>0){
    labels[w>h?'landscape orientation':w<h?'portrait orientation':'square orientation']=1;
    if(w/h>=2.3)labels['wide image']=1;
    if(w*h>=12000000)labels['high resolution']=1;
  }
  if(metadata['latitude']!=null&&metadata['longitude']!=null)labels['geotagged']=1;
  return labels;
}
Map<String,double> sanitizeLabels(Map<String,double> raw,{double minimum=0.65,int limit=20}){
  final result=<String,double>{};
  for(final entry in raw.entries){
    final label=canonicalLabel(entry.key),score=entry.value;
    if(!validContentLabel(label)||!score.isFinite||score<minimum||score>1)continue;
    if(!result.containsKey(label)||result[label]!<score)result[label]=score;
  }
  final sorted=result.entries.toList()..sort((a,b){final order=b.value.compareTo(a.value);return order==0?a.key.compareTo(b.key):order;});
  return Map.fromEntries(sorted.take(limit));
}
class LocalContentLabeler {
  final ImageLabeler _engine=ImageLabeler(options:ImageLabelerOptions(confidenceThreshold:0.65));
  Future<Map<String,double>> classify(File preview) async {
    if(!contentModelSupported)throw UnsupportedError('Image labeling is supported on Android and iOS');
    if(!await preview.exists()||await preview.length()>1024*1024)throw StateError('Missing or oversized cached preview');
    final labels=await _engine.processImage(InputImage.fromFilePath(preview.path));
    final raw=<String,double>{};
    for(final label in labels){if(!raw.containsKey(label.label)||raw[label.label]!<label.confidence)raw[label.label]=label.confidence;}
    return sanitizeLabels(raw);
  }
  Future<void> close()=>_engine.close();
}
