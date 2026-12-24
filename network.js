const configuredApi = document.querySelector('meta[name="poker-api"]').content;
const api = configuredApi || location.origin;
const validCode = /^[A-Z2-9]{10}$/;

export function currentRoom() {
  const locationUrl = new URL(location.href);
  const value = configuredApi ? locationUrl.searchParams.get('room') :
    locationUrl.pathname.match(/^\/room\/([^/]+)\/?$/)?.[1];
  const code = value?.toUpperCase();
  return validCode.test(code ?? '') ? code : undefined;
}

export function roomUrl(code) {
  const url = new URL(configuredApi ? './' : `room/${code}`, document.baseURI);
  if (configuredApi) url.searchParams.set('room', code);
  return url;
}

export function roomKey(code) { return `felt-house:${code}`; }

export async function post(path, body) {
  const response = await fetch(new URL(path, api), {
    method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Could not open the table.');
  return data;
}

export class Connection {
  constructor(code, token, { message, status }) {
    Object.assign(this, { code, token, message, status });
    this.delay = 300;
    this.open();
  }

  open() {
    this.status('Connecting');
    const url = new URL(`/api/rooms/${this.code}/socket`, api);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = new WebSocket(url);
    this.socket = socket;
    socket.onopen = () => this.send({ type: 'auth', token: this.token });
    socket.onmessage = event => {
      const data = JSON.parse(event.data);
      if (data.type === 'state') {
        if (!this.ready) this.status('Connected');
        this.ready = true;
        this.delay = 300;
      }
      this.message(data);
    };
    socket.onclose = event => {
      this.ready = false;
      if (event.code === 4001 || event.code === 1008) {
        this.status(event.reason || 'Connection closed');
        return;
      }
      this.status('Reconnecting');
      this.retry = setTimeout(() => this.open(), this.delay);
      this.delay = Math.min(this.delay * 2, 8000);
    };
  }

  send(data) {
    if (this.socket?.readyState !== WebSocket.OPEN) return false;
    this.socket.send(JSON.stringify(data));
    return true;
  }
}
