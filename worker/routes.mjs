const signIn = '/signin-with-chatgpt?return_to=%2Fdashboard';
const headers = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'private, no-store',
  'x-content-type-options': 'nosniff'
};

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const id = request.headers.get('oai-authenticated-user-id');
    if (!['GET', 'HEAD'].includes(request.method)) {
      return new Response(null, {status:405, headers:{allow:'GET, HEAD'}});
    }
    const html = body => new Response(request.method === 'HEAD' ? null : body, {headers});
    if (url.pathname === '/') {
      return html(landing.replaceAll('__ENTRY__', id ? '/dashboard' : signIn)
        .replaceAll('__LABEL__', id ? '进入护理工作台' : '登录工作台'));
    }
    if (url.pathname === '/dashboard' || url.pathname === '/dashboard/') {
      if (!id) {
        return new Response(null, {status:302, headers:{location:signIn,'cache-control':'no-store'}});
      }
      const email = request.headers.get('oai-authenticated-user-email')?.toLowerCase();
      const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(id));
      const suffix = Array.from(new Uint8Array(hash), x => x.toString(16).padStart(2, '0')).join('');
      const emailHash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(email || ''));
      const owner = Array.from(new Uint8Array(emailHash), x => x.toString(16).padStart(2, '0')).join('') === '5ad7b138ba7ffa7cad395f5c35d56eb051b33c5734bf87cd4cfeb42735f3f33b';
      const key = owner ? 'managemed-v1' : 'managemed-v1:'+suffix;
      return html(dashboard.replace('__STORAGE_KEY__', key));
    }
    return new Response('页面不存在', {status:404, headers});
  }
};
