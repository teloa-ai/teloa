import assert from 'node:assert/strict'
import test from 'node:test'
import {artifactInputSourceMarker,readArtifactInputSourceMarker,artifactContent,artifactInheritedSnapshots} from '../src/index.ts'

test('成果输入来源标记只接受固定身份/版本的完整单行，不能由相似正文授予引用',()=>{
 const source={artifactId:'adf81f0e-5078-4461-8a16-d4eafab1c557',version:4}
 const marker=artifactInputSourceMarker(source)
 assert.equal(marker,'[teloa-artifact-source:adf81f0e-5078-4461-8a16-d4eafab1c557:v4]')
 assert.deepEqual(readArtifactInputSourceMarker(marker),source)
 for(const value of [`说明 ${marker}`,`${marker}\n说明`,`${marker}\n`,`${marker}\r`,'[teloa-artifact-source:bad:v4]',marker.replace(':v4',':v0'),marker.replace(':v4',':v9007199254740992')])assert.equal(readArtifactInputSourceMarker(value),null)
 assert.throws(()=>artifactInputSourceMarker({...source,version:0}))
 assert.throws(()=>artifactInputSourceMarker({...source,artifactId:'bad'}))
})

test('复制读取元数据只包含固定内容内的文件和消息，普通正文不能自报此字段',()=>{
 const file='a'.repeat(64),message='b'.repeat(64),image='c'.repeat(64),content=artifactContent({title:'复制成果',sections:[],snapshotIds:[file],messageSnapshotIds:[message],messageImages:[{messageSnapshotId:message,blockIndex:0,snapshotId:image}],note:'保存'})
 const inherited={files:[file,image],messages:[message]}
 assert.deepEqual(artifactInheritedSnapshots(inherited,content),inherited)
 for(const value of [{files:[file,file],messages:[]},{files:[message],messages:[]},{files:[],messages:[image]},{files:[file],messages:[],authorized:true},{files:[]},{files:'all',messages:[]}])assert.throws(()=>artifactInheritedSnapshots(value,content),{code:'teloa/invalid-input'})
 assert.throws(()=>artifactContent({...content,inheritedSnapshots:inherited}),{code:'teloa/invalid-input'})
})
