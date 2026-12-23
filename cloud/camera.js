export function createMedicationCamera(dialog, {mediaDevices=navigator.mediaDevices}={}) {
  const video=dialog.querySelector('video');
  const image=dialog.querySelector('img');
  const status=dialog.querySelector('[role=status]');
  const capture=dialog.querySelector('[data-capture]');
  const retake=dialog.querySelector('[data-retake]');
  const confirm=dialog.querySelector('[data-confirm]');
  let stream, imageUrl, shot, revision=0, accept;

  function releaseStream() {
    for (const track of stream?.getTracks()??[]) track.stop();
    stream=undefined;
    video.srcObject=null;
  }

  function releaseImage() {
    if (imageUrl) URL.revokeObjectURL(imageUrl);
    imageUrl=undefined;
    shot=undefined;
    image.removeAttribute('src');
  }

  function cleanup() {
    ++revision;
    releaseStream();
    releaseImage();
    accept=undefined;
    video.hidden=false;
    image.hidden=true;
    capture.disabled=confirm.disabled=true;
    retake.disabled=true;
  }

  function dismiss() {
    cleanup();
    if (dialog.open) dialog.close();
  }

  async function start() {
    const attempt=++revision;
    releaseStream();
    releaseImage();
    image.hidden=true;
    video.hidden=false;
    capture.disabled=confirm.disabled=retake.disabled=true;
    status.textContent='正在连接摄像头…';
    try {
      if (!globalThis.isSecureContext || !mediaDevices?.getUserMedia) {
        status.textContent='请使用 HTTPS 和支持摄像头的浏览器。';
        return;
      }
      const granted=await mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});
      if (attempt!==revision || !dialog.open) {
        for (const track of granted.getTracks()) track.stop();
        return;
      }
      stream=granted;
      video.srcObject=stream;
      await video.play();
      if (attempt!==revision || !dialog.open) return;
      status.textContent='实时预览';
      capture.disabled=video.videoWidth===0;
    } catch(error) {
      if (attempt!==revision || !dialog.open) return;
      releaseStream();
      status.textContent=error.name==='NotAllowedError'?'摄像头权限被拒绝。允许权限后可重试。':
        error.name==='NotFoundError'?'未检测到摄像头。连接摄像头后可重试。':'无法启动摄像头，请检查设备后重试。';
      retake.disabled=false;
    }
  }

  function captureFrame() {
    if (!stream || !video.videoWidth) return;
    capture.disabled=true;
    const attempt=revision;
    const canvas=document.createElement('canvas');
    const scale=Math.min(1,1280/Math.max(video.videoWidth,video.videoHeight));
    canvas.width=Math.round(video.videoWidth*scale);
    canvas.height=Math.round(video.videoHeight*scale);
    const drawing=canvas.getContext('2d');
    if (!drawing) {
      status.textContent='无法读取摄像头图像，请重试。';
      capture.disabled=false;
      return;
    }
    drawing.drawImage(video,0,0,canvas.width,canvas.height);
    canvas.toBlob(blob=>{
      if (attempt!==revision || !dialog.open) return;
      if (!blob) {
        status.textContent='拍摄失败，请重试。';
        capture.disabled=false;
        return;
      }
      releaseStream();
      shot=blob;
      imageUrl=URL.createObjectURL(blob);
      image.src=imageUrl;
      image.hidden=false;
      video.hidden=true;
      retake.disabled=confirm.disabled=false;
      status.textContent='照片预览';
    },'image/jpeg',0.85);
  }

  video.addEventListener('loadedmetadata',()=>{
    if (stream && dialog.open) capture.disabled=video.videoWidth===0;
  });
  capture.addEventListener('click',captureFrame);
  retake.addEventListener('click',start);
  confirm.addEventListener('click',()=>{
    if (!shot) return;
    const blob=shot;
    const callback=accept;
    dismiss();
    callback?.(blob);
  });
  for (const button of dialog.querySelectorAll('[data-camera-close]')) button.addEventListener('click',dismiss);
  dialog.addEventListener('cancel',event=>{event.preventDefault();dismiss();});
  dialog.addEventListener('close',()=>{if (!dialog.open) cleanup();});
  window.addEventListener('pagehide',dismiss);

  return {
    open(taskLabel,onAccept) {
      dismiss();
      dialog.querySelector('[data-task-context]').textContent=taskLabel;
      accept=onAccept;
      dialog.showModal();
      return start();
    },
    dismiss
  };
}
