import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { render } from './render.mjs';

test('serial and bounded pipelines retain every RGBA frame, clock and motion-blur sample', { timeout: 180000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-frame-pipeline-'));
  try {
    writeFileSync(join(root, 'index.html'), `<!doctype html><style>html,body{margin:0;background:transparent}</style><canvas width="192" height="108"></canvas><script>
    const canvas=document.querySelector('canvas'),ctx=canvas.getContext('2d',{willReadFrequently:true});
    window.film={width:192,height:108,duration:1,frame(t){ctx.clearRect(0,0,192,108);ctx.fillStyle='rgba(12,150,222,.65)';ctx.fillRect(Math.floor(t*90),0,70,108);ctx.fillStyle='#fff';ctx.font='18px sans-serif';ctx.fillText('Caption '+Math.floor(t*30),10,70);}};
    </script>`);
    for (const samples of [1, 3]) {
      const hashes=[];
      for (const pipelineFrames of [1, 2]) {
        const result = await render([root], { out: join(root, `${samples}-${pipelineFrames}.mov`),
          fps:29.97,workers:1,alpha:true,silent:true,fine:true,samples,pipelineFrames,partSeconds:0.5,
          hardware:false,straight:false,compose:false,format:{video:['-c:v','png','-threads','1'],pix:'format=rgba',audio:[],tag:[]},onProgress(){} });
        hashes.push(execFileSync('ffmpeg',['-v','error','-i',result.out,'-map','0:v','-pix_fmt','rgba','-f','framemd5','-'],{encoding:'utf8'}));
        assert.ok(result.timings.totalMs > 0);assert.ok(result.timings.seekMs > 0);assert.ok(result.timings.captureMs > 0);
        assert.equal(result.timings.capturedSamples,30*samples);assert.ok(result.timings.peakQueuedFrames<=pipelineFrames);
        assert.equal(result.timings.pipelineFrames,pipelineFrames);
      }
      assert.equal(hashes[0], hashes[1],`identical decoded pixels, timestamps and frame count (${samples} samples)`);
    }
  } finally {rmSync(root,{recursive:true,force:true});}
});
