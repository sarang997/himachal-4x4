import { paintRelief, type ReliefJob } from './relief.ts';

export interface ReliefReply { readonly picture: ImageBitmap; readonly took: number }

addEventListener('message', ({ data }: MessageEvent<ReliefJob>) => {
  const began = performance.now();
  const { data: pixels, width, height } = paintRelief(data);
  void createImageBitmap(new ImageData(pixels, width, height)).then((picture) => {
    postMessage({ picture, took: performance.now() - began } satisfies ReliefReply, { transfer: [picture] });
  });
});
