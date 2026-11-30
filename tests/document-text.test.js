import test from 'node:test';
import assert from 'node:assert/strict';
import {cleanText,searchable,documentKind,textMatches,textEligible,MAX_TEXT} from '../web/document-text.js';
test('preserves Unicode and line endings, removes control characters',()=>assert.equal(cleanText('  café\r\nالعربية\u0000\n😀  '),'café\nالعربية\n😀'));
test('bounded text without truncating surrogate pairs',()=>{assert.equal([...cleanText('😀'.repeat(MAX_TEXT))].length,MAX_TEXT);assert.throws(()=>cleanText('a'.repeat(MAX_TEXT+1)))});
test('canonical Unicode and whitespace search',()=>assert.equal(searchable('CAFE\u0301\n  Total'),'café total'));
test('document categories align with native text patterns',()=>{assert.equal(documentKind('Invoice amount due'),'invoice');assert.equal(documentKind('Faktur jumlah'),'invoice');assert.equal(documentKind('Receipt #1'),'receipt');assert.equal(documentKind('subtotal tax paid'),'receipt');assert.equal(documentKind('one\ntwo\nthree\nfour\nfive'),'document');assert.equal(documentKind('hello'),'text');assert.equal(documentKind(' '),'empty')});
test('hidden, empty and stale records never match',()=>{const r={version:1,text:'Invoice\nTotal $10',kind:'invoice'};assert.equal(textMatches(r,'invoice total','invoice'),true);assert.equal(textMatches({...r,hidden:true},''),false);assert.equal(textMatches({...r,version:0},''),false);assert.equal(textMatches({...r,text:''},''),false);assert.equal(textMatches(r,'','receipt'),false)});
test('still media only, trash excluded',()=>{assert.equal(textEligible({kind:'photo'}),true);assert.equal(textEligible({kind:'video'}),false);assert.equal(textEligible({kind:'photo',trashed:true}),false)});
