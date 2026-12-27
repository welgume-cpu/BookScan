import {detectPixels} from './crop.js';

self.onmessage=({data:{data,w,h,time}})=>{
  self.postMessage({quad:detectPixels(data,w,h),time});
};
