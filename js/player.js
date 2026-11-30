// js/player.js — Hybrid Engine: Native HTML5 <audio> (Brich Cloud) + YouTube IFrame (Opsional)
import { getSongKey } from './utils.js';

const shuffleArray = (arr) => {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
};

export class MusicPlayer {
    constructor(callbacks = {}) {
        this.playlist = [];
        this.originalPlaylist = [];
        this.currentSource = '';
        this.currentIndex = -1;
        this.isPlaying = false;
        this.isShuffle = false;
        this.repeatMode = 'none'; // 'none', 'all', 'one'
        this.activeEngine = 'audio'; // 'audio' | 'youtube'

        // Callback untuk komunikasi ke UI
        this.onStateChange = callbacks.onStateChange || (() => {});
        this.onSongChange = callbacks.onSongChange || (() => {});
        this.onError = callbacks.onError || (() => {});

        // Safari/iOS Specific State
        this.userHasInteracted = false;
        this.playAfterLoad = false;
        this.playerReady = false;

        this.ytPlayer = null;
        this.ytElementId = null;
        this.pendingYTVideoId = null;
        this.volume = 80;
        this.isMuted = false;
        this.consecutiveErrors = 0;

        this.audio = null;
        this.initAudioEngine();
        this.initInteractionListeners();
    }

    initAudioEngine() {
        if (typeof Audio === 'undefined') return;
        const audio = new Audio();
        audio.preload = 'metadata';
        audio.volume = this.volume / 100;

        audio.addEventListener('play', () => {
            if (this.activeEngine !== 'audio') return;
            this.isPlaying = true;
            this.consecutiveErrors = 0;
            this.onStateChange(true);
        });

        audio.addEventListener('pause', () => {
            if (this.activeEngine !== 'audio') return;
            this.isPlaying = false;
            this.onStateChange(false);
        });

        audio.addEventListener('ended', () => {
            if (this.activeEngine !== 'audio') return;
            this.handleTrackEnded();
        });

        audio.addEventListener('error', () => {
            if (this.activeEngine !== 'audio' || !audio.src) return;
            const errCode = audio.error?.code || 'AUDIO_ERROR';
            this.handlePlaybackError(errCode);
        });

        this.audio = audio;
    }

    // Mendeteksi interaksi pengguna (Penting untuk iOS!)
    initInteractionListeners() {
        const markInteracted = () => {
            if (!this.userHasInteracted) {
                this.userHasInteracted = true;
                if (this.ytPlayer && this.playerReady && !this.isMuted) {
                    try { this.ytPlayer.unMute(); } catch (e) {}
                }
            }
        };

        ['click', 'touchstart', 'keydown'].forEach(event => {
            document.addEventListener(event, markInteracted, { once: true, passive: true });
        });
    }

    // Setup YouTube IFrame (opsional / hybrid untuk lagu YouTube)
    initYTPlayer(elementId) {
        this.ytElementId = elementId;
        if (typeof window === 'undefined' || typeof document === 'undefined') return;

        window.onYouTubeIframeAPIReady = () => {
            this.createYTPlayer(elementId);
        };

        if (!window.YT || !window.YT.Player) {
            if (!document.querySelector('script[src="https://www.youtube.com/iframe_api"]')) {
                const tag = document.createElement('script');
                tag.src = 'https://www.youtube.com/iframe_api';
                const firstScriptTag = document.getElementsByTagName('script')[0];
                if (firstScriptTag && firstScriptTag.parentNode) {
                    firstScriptTag.parentNode.insertBefore(tag, firstScriptTag);
                } else {
                    document.head.appendChild(tag);
                }
            }
        } else {
            this.createYTPlayer(elementId);
        }
    }

    createYTPlayer(elementId) {
        if (this.ytPlayer || !document.getElementById(elementId)) return;
        this.ytPlayer = new YT.Player(elementId, {
            height: '100%',
            width: '100%',
            playerVars: {
                autoplay: 0,
                controls: 0,
                disablekb: 1,
                enablejsapi: 1,
                fs: 0,
                iv_load_policy: 3,
                playsinline: 1,
                rel: 0,
                showinfo: 0,
                origin: window.location.origin,
                host: 'https://www.youtube.com'
            },
            events: {
                onReady: (e) => this.onPlayerReady(e),
                onStateChange: (e) => this.onPlayerStateChange(e),
                onError: (e) => this.onPlayerError(e)
            }
        });
    }

    onPlayerReady() {
        this.playerReady = true;
        this.ytPlayer.setVolume(this.volume);
        if (this.isMuted) this.ytPlayer.mute();
        if (this.pendingYTVideoId && this.activeEngine === 'youtube') {
            const vid = this.pendingYTVideoId;
            this.pendingYTVideoId = null;
            this.playAfterLoad = true;
            this.ytPlayer.loadVideoById(vid);
        }
    }

    onPlayerStateChange(event) {
        if (this.activeEngine !== 'youtube') return;

        const playing = event.data === YT.PlayerState.PLAYING;
        this.isPlaying = playing;

        if (playing) {
            this.consecutiveErrors = 0;
        }

        this.onStateChange(this.isPlaying);

        if (event.data === YT.PlayerState.CUED && this.playAfterLoad) {
            if (this.userHasInteracted) {
                this.ytPlayer.playVideo();
            }
            this.playAfterLoad = false;
        }

        if (event.data === YT.PlayerState.ENDED) {
            this.handleTrackEnded();
        }
    }

    onPlayerError(event) {
        if (this.activeEngine !== 'youtube') return;
        this.handlePlaybackError(event.data);
    }

    handleTrackEnded() {
        if (this.repeatMode === 'one') {
            this.seekTo(0);
            this.play();
        } else if (this.repeatMode === 'all') {
            this.next();
        } else {
            if (this.currentIndex < this.playlist.length - 1) {
                this.playAt(this.currentIndex + 1);
            } else {
                this.isPlaying = false;
                this.onStateChange(false);
            }
        }
    }

    handlePlaybackError(errorCode) {
        const failedSong = this.getCurrentSong();
        console.error('Player Error:', errorCode, getSongKey(failedSong));

        this.consecutiveErrors += 1;
        this.isPlaying = false;
        this.onStateChange(false);

        const canAutoSkip =
            this.playlist.length > 1 &&
            this.consecutiveErrors < Math.min(this.playlist.length, 5);

        this.onError(errorCode, failedSong, canAutoSkip);

        if (canAutoSkip) {
            setTimeout(() => this.next(), 1200);
        }
    }

    getCurrentSong() {
        if (this.currentIndex < 0 || this.currentIndex >= this.playlist.length) return null;
        return this.playlist[this.currentIndex];
    }

    loadPlaylist(newPlaylist, sourceName, forceReload = false) {
        if (!Array.isArray(newPlaylist)) return;

        const currentSong = this.getCurrentSong();
        const currentKey = getSongKey(currentSong);
        const isDifferentSource = this.currentSource !== sourceName;

        this.currentSource = sourceName;
        this.originalPlaylist = [...newPlaylist];

        if (isDifferentSource || forceReload || this.playlist.length === 0) {
            this.playlist = this.isShuffle
                ? shuffleArray(this.originalPlaylist)
                : [...this.originalPlaylist];
        } else if (!this.isShuffle) {
            this.playlist = [...this.originalPlaylist];
        }

        if (currentKey) {
            this.currentIndex = this.playlist.findIndex(s => getSongKey(s) === currentKey);
        } else {
            this.currentIndex = -1;
        }
    }

    stopInactiveEngine(nextEngine) {
        if (nextEngine === 'audio' && this.ytPlayer && this.playerReady) {
            try { this.ytPlayer.pauseVideo(); } catch (_) {}
        } else if (nextEngine === 'youtube' && this.audio) {
            try { this.audio.pause(); } catch (_) {}
        }
    }

    playAt(index) {
        if (index < 0 || index >= this.playlist.length) return;

        this.currentIndex = index;
        const song = this.playlist[this.currentIndex];
        if (!song) return;

        // 1. Native HTML5 Audio (Brich Cloud / Direct Audio URL)
        if (song.audioUrl) {
            this.activeEngine = 'audio';
            this.stopInactiveEngine('audio');
            this.onSongChange(song);

            if (this.audio) {
                this.audio.src = song.audioUrl;
                this.audio.muted = this.isMuted;
                this.audio.volume = this.volume / 100;
                const playPromise = this.audio.play();
                if (playPromise && typeof playPromise.catch === 'function') {
                    playPromise.catch((err) => {
                        console.warn('Audio play interrupted/blocked:', err?.message || err);
                    });
                }
            }
            return;
        }

        // 2. YouTube IFrame Fallback
        if (song.videoId) {
            this.activeEngine = 'youtube';
            this.stopInactiveEngine('youtube');
            this.onSongChange(song);

            if (this.ytPlayer && this.playerReady) {
                this.playAfterLoad = true;
                this.ytPlayer.loadVideoById(song.videoId);
            } else {
                this.pendingYTVideoId = song.videoId;
                if (this.ytElementId) this.initYTPlayer(this.ytElementId);
            }
        }
    }

    play() {
        if (this.currentIndex === -1 && this.playlist.length > 0) {
            this.playAt(0);
            return;
        }
        if (this.activeEngine === 'audio' && this.audio) {
            this.audio.play().catch(() => {});
        } else if (this.activeEngine === 'youtube' && this.ytPlayer && this.playerReady) {
            this.ytPlayer.playVideo();
        }
    }

    pause() {
        if (this.activeEngine === 'audio' && this.audio) {
            this.audio.pause();
        } else if (this.activeEngine === 'youtube' && this.ytPlayer && this.playerReady) {
            this.ytPlayer.pauseVideo();
        }
    }

    togglePlay() {
        if (this.isPlaying) this.pause();
        else this.play();
    }

    next() {
        if (this.playlist.length === 0) return;
        const nextIndex = (this.currentIndex + 1) % this.playlist.length;
        this.playAt(nextIndex);
    }

    prev() {
        if (this.playlist.length === 0) return;
        const prevIndex = (this.currentIndex - 1 + this.playlist.length) % this.playlist.length;
        this.playAt(prevIndex);
    }

    playNext(song) {
        if (!song) return false;
        const songKey = getSongKey(song);
        if (!songKey) return false;

        // Jika belum ada playlist aktif, langsung jadikan playlist dan putar
        if (this.playlist.length === 0 || this.currentIndex === -1) {
            this.loadPlaylist([song], 'queue', true);
            this.playAt(0);
            return true;
        }

        const currentSong = this.getCurrentSong();
        if (getSongKey(currentSong) === songKey) {
            // Jika sama dengan lagu yang sedang diputar, sisipkan salinan tepat setelahnya
            this.playlist.splice(this.currentIndex + 1, 0, song);
            return true;
        }

        // Hapus kemunculan lain agar tidak duplikat, lalu sesuaikan currentIndex
        const existingIdx = this.playlist.findIndex(s => getSongKey(s) === songKey);
        if (existingIdx !== -1) {
            this.playlist.splice(existingIdx, 1);
            if (existingIdx < this.currentIndex) {
                this.currentIndex -= 1;
            }
        }

        this.playlist.splice(this.currentIndex + 1, 0, song);
        return true;
    }

    toggleShuffle() {
        this.isShuffle = !this.isShuffle;
        if (this.originalPlaylist.length === 0) return this.isShuffle;

        const currentSong = this.getCurrentSong();
        const currentKey = getSongKey(currentSong);

        if (this.isShuffle) {
            if (currentSong) {
                const rest = this.originalPlaylist.filter(s => getSongKey(s) !== currentKey);
                this.playlist = [currentSong, ...shuffleArray(rest)];
            } else {
                this.playlist = shuffleArray(this.originalPlaylist);
            }
        } else {
            this.playlist = [...this.originalPlaylist];
        }

        if (currentKey) {
            this.currentIndex = this.playlist.findIndex(s => getSongKey(s) === currentKey);
        }

        return this.isShuffle;
    }

    toggleRepeat() {
        if (this.repeatMode === 'none') this.repeatMode = 'all';
        else if (this.repeatMode === 'all') this.repeatMode = 'one';
        else this.repeatMode = 'none';
        return this.repeatMode;
    }

    seekTo(percent) {
        const clamped = Math.max(0, Math.min(100, Number(percent) || 0));
        if (this.activeEngine === 'audio' && this.audio) {
            const duration = this.audio.duration;
            if (Number.isFinite(duration) && duration > 0) {
                this.audio.currentTime = duration * (clamped / 100);
            }
        } else if (this.activeEngine === 'youtube' && this.ytPlayer && this.playerReady && typeof this.ytPlayer.getDuration === 'function') {
            const duration = this.ytPlayer.getDuration();
            if (duration > 0) {
                this.ytPlayer.seekTo(duration * (clamped / 100), true);
            }
        }
    }

    seekBy(deltaSeconds) {
        if (this.activeEngine === 'audio' && this.audio) {
            const duration = this.audio.duration;
            if (Number.isFinite(duration) && duration > 0) {
                this.audio.currentTime = Math.max(0, Math.min(duration, (this.audio.currentTime || 0) + deltaSeconds));
            }
        } else if (this.activeEngine === 'youtube' && this.ytPlayer && this.playerReady && typeof this.ytPlayer.getCurrentTime === 'function') {
            const duration = this.ytPlayer.getDuration() || 0;
            const current = this.ytPlayer.getCurrentTime() || 0;
            if (duration > 0) {
                this.ytPlayer.seekTo(Math.max(0, Math.min(duration, current + deltaSeconds)), true);
            }
        }
    }

    seekToSeconds(seconds) {
        const targetRaw = Number(seconds) || 0;
        if (this.activeEngine === 'audio' && this.audio) {
            const duration = this.audio.duration;
            if (Number.isFinite(duration) && duration > 0) {
                this.audio.currentTime = Math.max(0, Math.min(duration, targetRaw));
            }
        } else if (this.activeEngine === 'youtube' && this.ytPlayer && this.playerReady && typeof this.ytPlayer.getDuration === 'function') {
            const duration = this.ytPlayer.getDuration() || 0;
            if (duration > 0) {
                this.ytPlayer.seekTo(Math.max(0, Math.min(duration, targetRaw)), true);
            }
        }
    }

    setVolume(val) {
        const numeric = Math.max(0, Math.min(100, Number(val)));
        this.volume = numeric;
        this.isMuted = numeric === 0;

        if (this.audio) {
            this.audio.muted = this.isMuted;
            this.audio.volume = numeric / 100;
        }
        if (this.ytPlayer && this.playerReady) {
            if (this.isMuted) {
                this.ytPlayer.mute();
            } else {
                this.ytPlayer.unMute();
                this.ytPlayer.setVolume(numeric);
            }
        }
    }

    toggleMute() {
        this.isMuted = !this.isMuted;
        if (!this.isMuted && this.volume === 0) this.volume = 50;

        if (this.audio) {
            this.audio.muted = this.isMuted;
            if (!this.isMuted) this.audio.volume = this.volume / 100;
        }
        if (this.ytPlayer && this.playerReady) {
            if (this.isMuted) {
                this.ytPlayer.mute();
            } else {
                this.ytPlayer.unMute();
                this.ytPlayer.setVolume(this.volume);
            }
        }
        return this.isMuted;
    }

    getProgress() {
        if (!this.isPlaying) return null;
        if (this.activeEngine === 'audio' && this.audio) {
            const total = Number.isFinite(this.audio.duration) ? this.audio.duration : 0;
            return {
                current: this.audio.currentTime || 0,
                total
            };
        }
        if (this.activeEngine === 'youtube' && this.ytPlayer && this.playerReady && typeof this.ytPlayer.getCurrentTime === 'function') {
            return {
                current: this.ytPlayer.getCurrentTime() || 0,
                total: this.ytPlayer.getDuration() || 0
            };
        }
        return null;
    }
}