export function createMedicationCamera(dialog, {mediaDevices=navigator.mediaDevices}={}) {
  const video=dialog.querySelector('video');
  const image=dialog.querySelector('img');
  const status=dialog.querySelector('[role=status]');
  const preview=status.parentElement;
  function show(state,message) {
    preview.dataset.state=state;
    status.textContent=message;
  }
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
    video.hidden=true;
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
    video.hidden=true;
    capture.disabled=confirm.disabled=retake.disabled=true;
    show('waiting','等待摄像头授权…');
    try {
      if (!globalThis.isSecureContext || !mediaDevices?.getUserMedia) {
        show('error','摄像头不可用。请使用 HTTPS 或 localhost，并检查浏览器支持。');
        return;
      }
      const granted=await mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});
      if (attempt!==revision || !dialog.open) {
        for (const track of granted.getTracks()) track.stop();
        return;
      }
      stream=granted;
      video.srcObject=stream;
      video.hidden=false;
      await video.play();
      if (attempt!==revision || !dialog.open) return;
      show('live','实时预览');
      for(const track of granted.getVideoTracks())track.addEventListener('ended',()=>{
        if(attempt!==revision||stream!==granted)return;
        releaseStream();
        video.hidden=true;
        capture.disabled=true;
        retake.disabled=false;
        show('error','摄像头连接已断开，可以重试。');
      },{once:true});
      capture.disabled=video.videoWidth===0;
    } catch(error) {
      if (attempt!==revision || !dialog.open) return;
      releaseStream();
      video.hidden=true;
      const reasons={NotAllowedError:'摄像头权限被拒绝。允许权限后可重试。',
        NotFoundError:'未检测到摄像头。连接摄像头后可重试。',
        NotReadableError:'摄像头可能被占用。关闭其它使用摄像头的应用后重试。'};
      show('error',reasons[error.name]??'无法启动摄像头，请检查设备后重试。');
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
      show('photo','照片预览');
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
