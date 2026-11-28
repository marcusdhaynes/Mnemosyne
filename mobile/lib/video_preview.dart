import 'dart:io';
import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:video_player/video_player.dart';
import 'package:video_thumbnail/video_thumbnail.dart';
import 'package:url_launcher/url_launcher.dart';

bool get inlineVideoSupported=>Platform.isAndroid||Platform.isIOS||Platform.isMacOS;
bool get videoThumbnailSupported=>Platform.isAndroid||Platform.isIOS;

Future<Uint8List?> createVideoThumbnail(File file) async {
  if(!videoThumbnailSupported)return null;
  return VideoThumbnail.thumbnailData(video:file.path,imageFormat:ImageFormat.JPEG,maxWidth:320,maxHeight:320,quality:70,timeMs:0);
}
Future<bool> openExternalVideo(File file) async {
  if(!Platform.isWindows&&!Platform.isLinux&&!Platform.isMacOS)return false;
  return launchUrl(Uri.file(file.path),mode:LaunchMode.externalApplication);
}
class LocalVideoPreview extends StatefulWidget {
  final File file;
  const LocalVideoPreview({super.key,required this.file});
  @override State<LocalVideoPreview> createState()=>_LocalVideoPreviewState();
}
class _LocalVideoPreviewState extends State<LocalVideoPreview>{
  late final VideoPlayerController controller;
  String? error;
  @override void initState(){
    super.initState();
    controller=VideoPlayerController.file(widget.file);
    controller.initialize().then((_) {if(mounted)setState((){});}).catchError((Object e){if(mounted)setState(()=>error='This video cannot be decoded on this device.');});
  }
  @override void dispose(){controller.dispose();super.dispose();}
  @override Widget build(BuildContext context){
    if(error!=null)return Text(error!);
    return ValueListenableBuilder<VideoPlayerValue>(valueListenable:controller,builder:(context,value,_){
      if(value.hasError)return const Text('Playback error. Original file is preserved.');
      if(!value.isInitialized)return const Center(child:CircularProgressIndicator());
      return Column(mainAxisSize:MainAxisSize.min,children:[
        ConstrainedBox(constraints:const BoxConstraints(maxHeight:320),child:AspectRatio(aspectRatio:value.aspectRatio>0?value.aspectRatio:16/9,child:VideoPlayer(controller))),
        VideoProgressIndicator(controller,allowScrubbing:true,padding:const EdgeInsets.symmetric(vertical:8)),
        Row(mainAxisAlignment:MainAxisAlignment.center,children:[
          IconButton(tooltip:value.isPlaying?'Pause':'Play',icon:Icon(value.isPlaying?Icons.pause:Icons.play_arrow),onPressed:()async{if(value.isPlaying){await controller.pause();}else{if(value.position>=value.duration)await controller.seekTo(Duration.zero);await controller.play();}}),
          Text(value.position.toString().split('.').first+' / '+value.duration.toString().split('.').first)
        ])
      ]);
    });
  }
}
