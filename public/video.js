export class TableVideo {
  constructor({ send, onChange, onError }) {
    Object.assign(this, { send, onChange, onError, peers: new Map(), players: [], iceServers: [] });
  }

  get active() {
    return this.local?.getVideoTracks().some(track => track.readyState === 'live') ?? false;
  }

  stream(id) {
    if (id === this.self) return this.local;
    const peer = this.peers.get(id);
    return peer?.pc.connectionState === 'connected' ? peer.remote : null;
  }

  eligible(player) {
    return player && player.id !== this.self && player.online && (this.active || player.camera);
  }

  async update(self, players, iceServers = []) {
    Object.assign(this, { self, players, iceServers });
    for (const [id, entry] of this.peers) {
      const player = players.find(player => player.id === id);
      if (!this.eligible(player) || player.mediaSession !== entry.session) this.drop(id);
    }
    if (!globalThis.RTCPeerConnection) return;
    for (const player of players) {
      if (!this.eligible(player) || this.peers.has(player.id) || self > player.id) continue;
      try { this.peer(player); } catch { this.onError(); }
    }
    this.onChange();
  }

  async toggle() {
    if (this.active) {
      this.stopLocal();
    } else {
      const generation = this.generation;
      try {
        const local = await navigator.mediaDevices.getUserMedia({
          audio: false, video: { width: { ideal: 480, max: 640 }, height: { ideal: 360, max: 480 }, frameRate: { ideal: 15, max: 20 } }
        });
        if (generation !== this.generation) {
          local.getTracks().forEach(track => track.stop());
          return;
        }
        this.local = local;
        local.getVideoTracks()[0].onended = () => this.stopLocal();
        this.send({ type: 'camera', enabled: true });
      } catch {
        this.onError();
        return;
      }
    }
    await this.replaceTracks();
    await this.update(this.self, this.players, this.iceServers);
  }

  stopLocal() {
    this.local?.getTracks().forEach(track => track.stop());
    this.local = null;
    this.send({ type: 'camera', enabled: false });
    void this.replaceTracks();
    this.onChange();
  }

  async replaceTracks() {
    const track = this.local?.getVideoTracks()[0] ?? null;
    await Promise.allSettled([...this.peers.values()].map(peer => peer.sender?.replaceTrack(track)));
  }

  async receive(from, fromSession, signal) {
    const player = this.players.find(item => item.id === from);
    if (!globalThis.RTCPeerConnection || !this.eligible(player) || player.mediaSession !== fromSession) return;
    try {
      const entry = this.peer(player);
      entry.queue = entry.queue.catch(() => {}).then(async () => {
        if (this.peers.get(from) !== entry) return;
        const { pc } = entry;
        if (signal.candidate) {
          if (pc.remoteDescription) await pc.addIceCandidate(signal.candidate);
          else if (entry.candidates.length < 64) entry.candidates.push(signal.candidate);
        } else if (signal.description) {
          const description = signal.description;
          if ((description.type === 'offer') !== (this.self > from)) return;
          if (description.type !== 'offer' && description.type !== 'answer') return;
          await pc.setRemoteDescription(description);
          for (const candidate of entry.candidates.splice(0)) {
            try { await pc.addIceCandidate(candidate); } catch { /* Stale candidate after ICE restart. */ }
          }
          if (description.type === 'offer') {
            const transceiver = pc.getTransceivers()[0];
            transceiver.direction = 'sendrecv';
            entry.sender = transceiver.sender;
            await entry.sender.replaceTrack(this.local?.getVideoTracks()[0] ?? null);
            await pc.setLocalDescription();
            this.signal(from, entry, { description: pc.localDescription });
          }
        }
      });
      await entry.queue;
    } catch {
      this.onChange();
    }
  }

  signal(to, entry, signal) {
    if (this.peers.get(to) === entry) this.send({ type: 'signal', to, toSession: entry.session, signal });
  }

  peer({ id, mediaSession }) {
    if (this.peers.has(id)) return this.peers.get(id);
    const pc = new RTCPeerConnection({ iceServers: this.iceServers });
    const entry = { pc, session: mediaSession, remote: new MediaStream(), candidates: [], queue: Promise.resolve(), restarted: false };
    this.peers.set(id, entry);
    if (this.self < id) {
      const track = this.local?.getVideoTracks()[0];
      entry.sender = pc.addTransceiver(track ?? 'video', { direction: 'sendrecv' }).sender;
      pc.onnegotiationneeded = async () => {
        try {
          await pc.setLocalDescription();
          this.signal(id, entry, { description: pc.localDescription });
        } catch { this.onChange(); }
      };
    }
    pc.onicecandidate = event => {
      if (event.candidate) this.signal(id, entry, { candidate: event.candidate });
    };
    pc.ontrack = event => {
      entry.remote.addTrack(event.track);
      event.track.onunmute = this.onChange;
      this.onChange();
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' && this.self < id && !entry.restarted) {
        entry.restarted = true;
        pc.restartIce();
      }
      this.onChange();
    };
    return entry;
  }

  drop(id) {
    const entry = this.peers.get(id);
    this.peers.delete(id);
    entry?.pc.close();
  }

  reset() {
    this.generation = (this.generation ?? 0) + 1;
    this.local?.getTracks().forEach(track => track.stop());
    this.local = null;
    for (const id of this.peers.keys()) this.drop(id);
    this.onChange();
  }
}
