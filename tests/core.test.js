const test=require('node:test'),assert=require('node:assert/strict');process.env.NODE_ENV='test';const {indianWords,money}=require('../server');
test('money rounds safely',()=>{assert.equal(money(0.1+0.2),0.3);assert.equal(money(123.456),123.46)});
test('Indian amount words',()=>{assert.equal(indianWords(0),'Rupees Zero Only');assert.equal(indianWords(12345678.5),'Rupees One Crore Twenty Three Lakh Forty Five Thousand Six Hundred Seventy Eight and Fifty Paise Only');assert.equal(indianWords(100000),'Rupees One Lakh Only')});
