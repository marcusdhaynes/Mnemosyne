
import 'package:flutter/material.dart';

ThemeData mnemosyneTheme(){
 final scheme=ColorScheme.fromSeed(seedColor:const Color(0xffb99aff),brightness:Brightness.dark).copyWith(
  primary:const Color(0xffc9afff),secondary:const Color(0xff9bd9ff),surface:const Color(0xff29243e),onSurface:const Color(0xfffaf5ff));
 return ThemeData(useMaterial3:true,colorScheme:scheme,scaffoldBackgroundColor:const Color(0xff19162e),cardColor:const Color(0xff302843),visualDensity:VisualDensity.standard);
}

class GlassBackdrop extends StatelessWidget{
 final Widget child;
 const GlassBackdrop({super.key,required this.child});
 @override Widget build(BuildContext context)=>DecoratedBox(
 decoration:const BoxDecoration(gradient:LinearGradient(begin:Alignment.topLeft,end:Alignment.bottomRight,colors:[Color(0xff263e61),Color(0xff292344),Color(0xff41264f),Color(0xff1d2e50)],stops:[0,.35,.72,1])),
 child:child);
}

class GlassNavItem{
 final String label;
 final IconData icon;
 final VoidCallback? action;
 final bool selected;
 const GlassNavItem(this.label,this.icon,this.action,{this.selected=false});
}

BoxDecoration glassPanel({List<Color>? colors,double radius=18})=>BoxDecoration(
 gradient:LinearGradient(begin:Alignment.topLeft,end:Alignment.bottomRight,colors:colors??const [Color(0x435b527e),Color(0x292b253f)]),
 borderRadius:BorderRadius.circular(radius),border:Border.all(color:const Color(0x35d9c3ff)));

class GlassSideNav extends StatelessWidget{
 final List<GlassNavItem> items;
 const GlassSideNav({super.key,required this.items});
 @override Widget build(BuildContext context)=>Container(
 margin:const EdgeInsets.fromLTRB(10,8,0,10),padding:const EdgeInsets.all(12),decoration:glassPanel(),
 child:ListView(children:[
  const Padding(padding:EdgeInsets.fromLTRB(8,8,8,5),child:Icon(Icons.auto_awesome_mosaic_rounded,color:Color(0xffc7a2ff),size:44)),
  const Center(child:Text('Mnemosyne',style:TextStyle(fontSize:20,fontWeight:FontWeight.bold))),
  const Center(child:Text('Your memories, organized.',style:TextStyle(fontSize:10,color:Color(0xffd0c6e7)))),
  const SizedBox(height:20),
  for(final item in items)Padding(padding:const EdgeInsets.only(bottom:5),child:Semantics(selected:item.selected,child:Material(color:Colors.transparent,child:InkWell(
   borderRadius:BorderRadius.circular(12),onTap:item.action,
   child:Container(decoration:item.selected?glassPanel(colors:const [Color(0xff347bc0),Color(0xff8650c3)],radius:12):null,
    padding:const EdgeInsets.symmetric(horizontal:11,vertical:12),child:Row(children:[Icon(item.icon,size:21,color:item.action==null?Colors.white38:Colors.white),const SizedBox(width:10),Expanded(child:Text(item.label,style:TextStyle(color:item.action==null?Colors.white38:Colors.white)))]))
  ))))
 ]));
}

class GlassQuickActions extends StatelessWidget{
 final VoidCallback? onImport,onAlbum,onSmart;
 const GlassQuickActions({super.key,required this.onImport,required this.onAlbum,required this.onSmart});
 @override Widget build(BuildContext context)=>LayoutBuilder(builder:(context,box){
  final compact=box.maxWidth<540;
  return Row(children:[
   Expanded(child:_QuickTile(label:'Import Photos',description:'From your device or folder',icon:Icons.download_outlined,colors:const [Color(0xff327fc0),Color(0xff5454a8)],compact:compact,action:onImport)),
   const SizedBox(width:7),
   Expanded(child:_QuickTile(label:'Create Album',description:'Group photos your way',icon:Icons.add,colors:const [Color(0xff7854d0),Color(0xff843fa0)],compact:compact,action:onAlbum)),
   const SizedBox(width:7),
   Expanded(child:_QuickTile(label:'Smart Organize',description:'Explore automatic collections',icon:Icons.auto_awesome,colors:const [Color(0xffbc469a),Color(0xff8d3e89)],compact:compact,action:onSmart))
  ]);
 });
}
class _QuickTile extends StatelessWidget{
 final String label,description;
 final IconData icon;
 final List<Color> colors;
 final bool compact;
 final VoidCallback? action;
 const _QuickTile({required this.label,required this.description,required this.icon,required this.colors,required this.compact,required this.action});
 @override Widget build(BuildContext context){
  final glyph=Container(padding:EdgeInsets.all(compact?5:9),decoration:BoxDecoration(color:Colors.white.withValues(alpha:.16),borderRadius:BorderRadius.circular(10)),child:Icon(icon,size:compact?21:27,color:Colors.white));
  final text=Text(label,maxLines:compact?2:1,overflow:TextOverflow.ellipsis,style:TextStyle(fontSize:compact?11:15,fontWeight:FontWeight.w700,color:Colors.white));
  return Opacity(opacity:action==null?.5:1,child:Material(color:Colors.transparent,child:InkWell(onTap:action,borderRadius:BorderRadius.circular(15),child:Container(height:compact?72:79,padding:EdgeInsets.all(compact?8:12),decoration:glassPanel(colors:colors,radius:15),child:compact?
   Column(crossAxisAlignment:CrossAxisAlignment.start,mainAxisAlignment:MainAxisAlignment.center,children:[glyph,const SizedBox(height:3),Flexible(child:text)]):
   Row(children:[glyph,const SizedBox(width:10),Expanded(child:Column(mainAxisAlignment:MainAxisAlignment.center,crossAxisAlignment:CrossAxisAlignment.start,children:[text,Text(description,maxLines:1,overflow:TextOverflow.ellipsis,style:const TextStyle(fontSize:11,color:Color(0xffede2ff)))]))])))));
 }
}

class GlassInspector extends StatelessWidget{
 final String title;
 final Widget? preview;
 final VoidCallback? onOpen,onFavorite,onSources,onAlbums,onPeople,onDuplicates,onSmart;
 final bool favorite;
 final int pageCount,albumCount;
 const GlassInspector({super.key,required this.title,required this.preview,required this.onOpen,required this.onFavorite,required this.favorite,required this.onSources,required this.onAlbums,required this.onPeople,required this.onDuplicates,required this.onSmart,required this.pageCount,required this.albumCount});
 Widget heading(String text)=>Padding(padding:const EdgeInsets.fromLTRB(3,17,3,8),child:Text(text,style:const TextStyle(fontSize:16,fontWeight:FontWeight.bold)));
 Widget action(String label,IconData icon,VoidCallback? onTap)=>Padding(padding:const EdgeInsets.only(bottom:5),child:Material(color:Colors.transparent,child:InkWell(onTap:onTap,borderRadius:BorderRadius.circular(12),child:Container(decoration:glassPanel(radius:12),padding:const EdgeInsets.all(10),child:Row(children:[Icon(icon,size:19),const SizedBox(width:8),Expanded(child:Text(label,style:TextStyle(fontSize:12,color:onTap==null?Colors.white38:Colors.white))),const Icon(Icons.chevron_right,size:16)])))));
 @override Widget build(BuildContext context)=>Container(margin:const EdgeInsets.fromLTRB(0,8,10,10),padding:const EdgeInsets.all(12),decoration:glassPanel(),child:ListView(children:[
  Container(decoration:glassPanel(radius:15),padding:const EdgeInsets.all(8),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
    ClipRRect(borderRadius:BorderRadius.circular(11),child:AspectRatio(aspectRatio:1.55,child:preview??const ColoredBox(color:Color(0xff5c477b),child:Center(child:Icon(Icons.image_outlined,size:46))))),
    const SizedBox(height:9),Text(title,maxLines:2,overflow:TextOverflow.ellipsis,style:const TextStyle(fontWeight:FontWeight.w700)),
    const SizedBox(height:4),Text(preview==null?'Import a photo to get started.':'Selected library preview',style:const TextStyle(fontSize:11,color:Color(0xffd0c6e7)))
  ])),
  heading('Quick Actions'),action('View photo',Icons.image_outlined,onOpen),action(favorite?'Remove favorite':'Add to Favorites',Icons.favorite_border,onFavorite),
  heading('Your Collections'),action('Albums',Icons.collections_bookmark_outlined,onAlbums),action('People',Icons.people_outline,onPeople),action('Smart Collections',Icons.auto_awesome,onSmart),action('Duplicates Cleanup',Icons.compare_outlined,onDuplicates),
  heading('Devices & Sources'),action('Manage media sources',Icons.cloud_outlined,onSources),
  heading('Library'),Text('$pageCount media on this page · $albumCount albums',style:const TextStyle(fontSize:12,color:Color(0xffd0c6e7)))
 ]));
}
