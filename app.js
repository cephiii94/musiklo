// app.js
import { ThemeManager } from './js/theme.js';
import { MusicPlayer } from './js/player.js';
import * as UI from './js/ui.js';
import * as API from './js/api.js';
import { extractYouTubeId, extractBrichShareToken, getSongKey } from './js/utils.js';

// === 1. INISIALISASI ===
document.addEventListener('DOMContentLoaded', () => {
    // Jalankan Theme Manager
    new ThemeManager();

    // State Global Sederhana
    let brichCatalog = { configured: false, folderName: 'Brich Cloud', tracks: [] };
    let topChartsData = [];
    let koleksiData = [];
    let currentSearchResults = [];
    let userPlaylistsData = [];
    let playedHistory = [];
    let isInitialDataLoaded = false;
    let pendingQuickAddSong = null;

    const MAX_HISTORY_ITEMS = 20;

    // Versi data agar player selalu tahu jika hasil search / isi playlist berubah
    let dataVersion = 0;
    let loadedSource = '';
    let loadedVersion = -1;
    let isSeeking = false;

    // === 2. SETUP PLAYER & CALLBACKS ===
    const player = new MusicPlayer({
        onStateChange: (isPlaying) => {
            updatePlayPauseIcons(isPlaying);
            updateSpinAnimation(isPlaying);
            updateMediaSessionPlaybackState(isPlaying);
            if (isPlaying) startProgressLoop();
            else stopProgressLoop();
        },
        onSongChange: (song) => {
            updatePlayerInfoUI(song);
            UI.updateLyricsDisplay(song.artist, song.title);
            highlightActiveSong(getSongKey(song));
            addToHistory(song);
            updateMediaSessionMetadata(song);
        },
        onError: (code, song, willAutoSkip) => {
            const title = song ? UI.decodeHtml(song.title) : 'Lagu ini';
            const reason = (code === 101 || code === 150)
                ? 'diblokir untuk diputar di luar YouTube'
                : 'gagal dimuat';
            const suffix = willAutoSkip ? ' Melewati ke lagu berikutnya...' : '';
            UI.showToast(`"${title}" ${reason}.${suffix}`, 'error');
        }
    });

    // Inisialisasi YouTube Iframe (opsional / hybrid)
    player.initYTPlayer('youtube-player');

    // === 2B. MEDIA SESSION API (Lock Screen & Media Keys) ===
    const setupMediaSession = () => {
        if (!('mediaSession' in navigator)) return;
        const bindAction = (action, handler) => {
            try { navigator.mediaSession.setActionHandler(action, handler); } catch (_) {}
        };
        bindAction('play', () => player.play());
        bindAction('pause', () => player.pause());
        bindAction('previoustrack', () => player.prev());
        bindAction('nexttrack', () => player.next());
        bindAction('seekbackward', (details) => player.seekBy(-(details?.seekOffset || 10)));
        bindAction('seekforward', (details) => player.seekBy(details?.seekOffset || 10));
        bindAction('seekto', (details) => {
            if (details && typeof details.seekTime === 'number') {
                player.seekToSeconds(details.seekTime);
            }
        });
    };

    const updateMediaSessionMetadata = (song) => {
        if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined' || !song) return;
        try {
            navigator.mediaSession.metadata = new MediaMetadata({
                title: UI.decodeHtml(song.title),
                artist: UI.decodeHtml(song.artist),
                album: 'Musiklo',
                artwork: [
                    { src: song.thumbnailUrl, sizes: '480x360', type: 'image/jpeg' }
                ]
            });
        } catch (_) {}
    };

    const updateMediaSessionPlaybackState = (isPlaying) => {
        if (!('mediaSession' in navigator)) return;
        try {
            navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
        } catch (_) {}
    };

    const updateMediaSessionPosition = (current, total) => {
        if (!('mediaSession' in navigator) || typeof navigator.mediaSession.setPositionState !== 'function') return;
        if (!total || total <= 0 || current > total) return;
        try {
            navigator.mediaSession.setPositionState({
                duration: total,
                playbackRate: 1,
                position: Math.max(0, current)
            });
        } catch (_) {}
    };

    // === 2C. RIWAYAT PUTAR (PLAYED HISTORY) ===
    const loadHistory = () => {
        const stored = localStorage.getItem('musiklo_history');
        if (!stored) return;
        try {
            const parsed = JSON.parse(stored);
            playedHistory = Array.isArray(parsed) ? parsed : [];
        } catch (_) {
            playedHistory = [];
        }
    };

    const saveHistory = () => {
        localStorage.setItem('musiklo_history', JSON.stringify(playedHistory));
        dataVersion++;
        UI.renderPlayedSidebar(playedHistory);
    };

    const addToHistory = (song) => {
        const key = getSongKey(song);
        if (!key) return;
        const entry = {
            ...(song.id ? { id: song.id } : {}),
            ...(song.videoId ? { videoId: song.videoId } : {}),
            ...(song.audioUrl ? { audioUrl: song.audioUrl } : {}),
            ...(song.sourceType ? { sourceType: song.sourceType } : {}),
            title: song.title,
            artist: song.artist,
            thumbnailUrl: song.thumbnailUrl,
            playedAt: Date.now()
        };
        playedHistory = [entry, ...playedHistory.filter(item => getSongKey(item) !== key)]
            .slice(0, MAX_HISTORY_ITEMS);
        saveHistory();
    };

    // === 3. LOGIKA UTAMA (Main Logic) ===

    const setDesktopActiveNav = (navKey) => {
        document.querySelectorAll('.main-nav li').forEach(li => {
            li.classList.toggle('active', li.dataset.nav === navKey);
        });
    };

    const syncHighlightCurrentSong = () => {
        const currentSong = player.getCurrentSong();
        if (currentSong) highlightActiveSong(getSongKey(currentSong));
    };

    const goHome = () => {
        setDesktopActiveNav('home');
        if (isInitialDataLoaded) {
            UI.renderHomePage(topChartsData, koleksiData, brichCatalog);
            syncHighlightCurrentSong();
        } else {
            initApp();
        }
    };

    const initApp = async () => {
        UI.showLoader();
        loadUserPlaylists();
        loadHistory();
        renderUserPlaylistsUI();
        UI.renderPlayedSidebar(playedHistory);

        // Ambil Brich Cloud, Top Charts, & Koleksi secara paralel (jika salah satu gagal, sisanya tetap jalan!)
        const [brichRes, topChartsRes, koleksiRes] = await Promise.allSettled([
            API.fetchBrichCatalog(),
            API.fetchTopCharts(),
            API.fetchKoleksi()
        ]);

        if (brichRes.status === 'fulfilled' && brichRes.value) {
            brichCatalog = {
                configured: Boolean(brichRes.value.configured),
                folderName: brichRes.value.folderName || 'Brich Cloud',
                tracks: Array.isArray(brichRes.value.tracks) ? brichRes.value.tracks : []
            };
        } else {
            brichCatalog = { configured: false, folderName: 'Brich Cloud', tracks: [] };
        }

        topChartsData = (topChartsRes.status === 'fulfilled' && Array.isArray(topChartsRes.value))
            ? topChartsRes.value
            : [];
        koleksiData = (koleksiRes.status === 'fulfilled' && Array.isArray(koleksiRes.value))
            ? koleksiRes.value
            : [];

        isInitialDataLoaded = true;
        dataVersion++;

        UI.renderHomePage(topChartsData, koleksiData, brichCatalog);
        syncHighlightCurrentSong();
    };

    // Fungsi Handle Klik Lagu
    const handleSongClick = (index, source) => {
        let playlistToLoad = [];

        if (source === 'brich') playlistToLoad = brichCatalog.tracks;
        else if (source === 'topcharts') playlistToLoad = topChartsData;
        else if (source === 'koleksi') playlistToLoad = koleksiData;
        else if (source === 'search') playlistToLoad = currentSearchResults;
        else if (source === 'history') playlistToLoad = playedHistory;
        else if (source && source.startsWith('user-playlist-')) {
            const playlistName = source.slice('user-playlist-'.length);
            const target = userPlaylistsData.find(p => p.name === playlistName);
            if (target) playlistToLoad = target.songs;
        }

        const selectedSong = playlistToLoad[index];
        if (!selectedSong) return;

        // Sinkronkan playlist ke player jika sumber berubah atau data playlist/search baru
        const needsReload =
            loadedSource !== source ||
            loadedVersion !== dataVersion ||
            player.playlist.length === 0;

        if (needsReload) {
            player.loadPlaylist(playlistToLoad, source, true);
            loadedSource = source;
            loadedVersion = dataVersion;
        }

        const selectedKey = getSongKey(selectedSong);
        const playerIndex = player.isShuffle
            ? player.playlist.findIndex(s => getSongKey(s) === selectedKey)
            : index;

        if (playerIndex >= 0 && playerIndex < player.playlist.length) {
            player.playAt(playerIndex);
        }
    };

    // Fungsi Pencarian Pintar: Lokal 0ms (Brich Cloud + Koleksi) + Fallback YouTube
    const handleSearch = async (query) => {
        const trimmed = query.trim();
        if (!trimmed) return;

        const qLower = trimmed.toLowerCase();
        const localPool = [...brichCatalog.tracks, ...koleksiData, ...topChartsData];
        const seenKeys = new Set();
        const localMatches = [];

        localPool.forEach(song => {
            const key = getSongKey(song);
            if (!key || seenKeys.has(key)) return;
            const hay = `${UI.decodeHtml(song.title)} ${UI.decodeHtml(song.artist)}`.toLowerCase();
            if (hay.includes(qLower)) {
                seenKeys.add(key);
                localMatches.push(song);
            }
        });

        UI.showLoader();
        let ytResults = [];
        try {
            const fetched = await API.searchMusic(trimmed);
            if (Array.isArray(fetched)) ytResults = fetched;
        } catch (error) {
            // Jika YouTube API tidak dikonfigurasi/gagal, tetap tampilkan hasil lokal Brich Cloud
            console.warn('YouTube search skipped/failed:', error.message);
        }

        const merged = [...localMatches];
        ytResults.forEach(song => {
            const key = getSongKey(song);
            if (key && !seenKeys.has(key)) {
                seenKeys.add(key);
                merged.push(song);
            }
        });

        currentSearchResults = merged;
        dataVersion++;
        UI.renderSearchResults(currentSearchResults, trimmed);
        syncHighlightCurrentSong();
    };

    // === 4. HELPER UI UPDATES ===

    const updatePlayerInfoUI = (song) => {
        const setText = (sel, text) => document.querySelectorAll(sel).forEach(el => el.textContent = text);
        const setSrc = (sel, src) => document.querySelectorAll(sel).forEach(el => el.src = src);

        setText('#current-track-title, #current-track-title-mobile, #now-playing-card-title', UI.decodeHtml(song.title));
        setText('#current-track-artist, #current-track-artist-mobile, #now-playing-card-artist', UI.decodeHtml(song.artist));
        setSrc('#current-track-art, #current-track-art-mobile, #now-playing-card-art', song.thumbnailUrl);

        const ytLink = document.getElementById('now-playing-youtube-link');
        if (ytLink) {
            if (song.videoId) {
                ytLink.href = `https://www.youtube.com/watch?v=${encodeURIComponent(song.videoId)}`;
                ytLink.classList.remove('hidden');
            } else {
                ytLink.classList.add('hidden');
            }
        }

        const mobilePlayer = document.querySelector('.player-container-mobile');
        if (mobilePlayer) mobilePlayer.classList.remove('hidden');
    };

    const updatePlayPauseIcons = (isPlaying) => {
        const icons = document.querySelectorAll('#play-pause-icon, #play-pause-icon-mobile');
        icons.forEach(icon => {
            icon.classList.remove('fa-play-circle', 'fa-pause-circle');
            icon.classList.add(isPlaying ? 'fa-pause-circle' : 'fa-play-circle');
        });
    };

    const updateSpinAnimation = (isPlaying) => {
        document.querySelectorAll('#current-track-art, #current-track-art-mobile').forEach(img => {
            img.classList.toggle('is-playing', isPlaying);
        });
    };

    const updateVolumeIcon = (volume, isMuted) => {
        const icon = document.getElementById('volume-icon');
        if (!icon) return;
        icon.className = 'fas';
        if (isMuted || volume === 0) icon.classList.add('fa-volume-xmark');
        else if (volume < 50) icon.classList.add('fa-volume-low');
        else icon.classList.add('fa-volume-high');
    };

    const highlightActiveSong = (songKey) => {
        document.querySelectorAll('.active-song').forEach(el => el.classList.remove('active-song'));
        if (!songKey) return;
        document.querySelectorAll('.song-item-grid').forEach(el => {
            if (el.dataset.songKey === songKey) el.classList.add('active-song');
        });
    };

    // Progress Bar Loop
    let progressInterval;
    const startProgressLoop = () => {
        clearInterval(progressInterval);
        progressInterval = setInterval(() => {
            if (isSeeking) return;
            const progress = player.getProgress();
            if (progress && progress.total > 0) {
                const percent = (progress.current / progress.total) * 100;
                ['#progress-bar', '#progress-bar-mobile'].forEach(id => {
                    const el = document.querySelector(id);
                    if (el) el.value = percent;
                });
                ['#current-time-display', '#current-time-mobile'].forEach(id => {
                    const el = document.querySelector(id);
                    if (el) el.textContent = UI.formatTime(progress.current);
                });
                ['#total-time-display', '#total-time-mobile'].forEach(id => {
                    const el = document.querySelector(id);
                    if (el) el.textContent = UI.formatTime(progress.total);
                });
                updateMediaSessionPosition(progress.current, progress.total);
            }
        }, 1000);
    };
    const stopProgressLoop = () => clearInterval(progressInterval);

    // === 5. PLAYLIST FEATURE LOGIC ===

    const loadUserPlaylists = () => {
        const stored = localStorage.getItem('musiklo_playlists');
        if (stored) {
            try {
                const parsed = JSON.parse(stored);
                userPlaylistsData = Array.isArray(parsed) ? parsed : [];
            } catch (e) {
                console.error('Gagal parse local storage', e);
                userPlaylistsData = [];
            }
        }
    };

    const saveUserPlaylists = () => {
        localStorage.setItem('musiklo_playlists', JSON.stringify(userPlaylistsData));
        dataVersion++;
        renderUserPlaylistsUI();
    };

    const renderUserPlaylistsUI = () => {
        const container = document.getElementById('user-playlists-container');
        if (container) {
            container.innerHTML = '';
            userPlaylistsData.forEach(playlist => {
                const li = document.createElement('li');
                const a = document.createElement('a');
                a.href = '#';
                a.className = 'user-playlist-link';
                a.dataset.name = playlist.name;

                const icon = document.createElement('i');
                icon.className = 'fas fa-list-music';

                a.appendChild(icon);
                a.appendChild(document.createTextNode(` ${playlist.name}`));
                li.appendChild(a);
                container.appendChild(li);
            });
        }

        // Sinkronkan datalist autocomplete nama playlist di modal
        const datalist = document.getElementById('existing-playlists-datalist');
        if (datalist) {
            datalist.innerHTML = '';
            userPlaylistsData.forEach(playlist => {
                const opt = document.createElement('option');
                opt.value = playlist.name;
                datalist.appendChild(opt);
            });
        }
    };

    const openPlaylistModalWithSong = (song) => {
        const modal = document.getElementById('playlist-modal');
        const linkInput = document.getElementById('playlist-link');
        const nameInput = document.getElementById('playlist-name');
        if (!modal) return;
        pendingQuickAddSong = song || null;
        if (song && linkInput) {
            linkInput.value = song.audioUrl
                ? song.audioUrl
                : song.videoId
                    ? `https://www.youtube.com/watch?v=${song.videoId}`
                    : '';
        }
        modal.classList.remove('hidden');
        if (nameInput) nameInput.focus();
    };

    const exportPlaylistsJSON = () => {
        if (userPlaylistsData.length === 0) {
            UI.showToast('Belum ada playlist untuk dibackup.', 'info');
            return;
        }
        const payload = {
            app: 'Musiklo',
            version: 1,
            exportedAt: new Date().toISOString(),
            playlists: userPlaylistsData
        };
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        const dateStamp = new Date().toISOString().slice(0, 10);
        a.href = url;
        a.download = `musiklo-playlists-${dateStamp}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        UI.showToast(`Berhasil backup ${userPlaylistsData.length} playlist!`, 'success');
    };

    const importPlaylistsJSON = async (file) => {
        if (!file) return;
        try {
            const text = await file.text();
            const parsed = JSON.parse(text);
            const importedList = Array.isArray(parsed) ? parsed : parsed?.playlists;

            if (!Array.isArray(importedList)) {
                UI.showToast('Format file backup tidak valid.', 'error');
                return;
            }

            let addedPlaylists = 0;
            let addedSongs = 0;

            importedList.forEach(item => {
                if (!item || typeof item.name !== 'string' || !Array.isArray(item.songs)) return;
                const cleanName = item.name.trim();
                if (!cleanName) return;

                const validSongs = item.songs
                    .filter(s => s && ((typeof s.audioUrl === 'string' && s.audioUrl.trim()) || (typeof s.videoId === 'string' && s.videoId.length === 11)))
                    .map(s => ({
                        ...(s.id ? { id: String(s.id) } : {}),
                        ...(s.videoId ? { videoId: s.videoId } : {}),
                        ...(s.audioUrl ? { audioUrl: String(s.audioUrl) } : {}),
                        ...(s.sourceType ? { sourceType: String(s.sourceType) } : {}),
                        title: String(s.title || 'Lagu'),
                        artist: String(s.artist || 'Unknown Artist'),
                        thumbnailUrl: String(
                            s.thumbnailUrl ||
                            (s.videoId ? `https://img.youtube.com/vi/${s.videoId}/hqdefault.jpg` : './icons/icon.svg')
                        )
                    }));

                const existingIdx = userPlaylistsData.findIndex(p => p.name === cleanName);
                if (existingIdx === -1) {
                    userPlaylistsData.push({ name: cleanName, songs: validSongs });
                    addedPlaylists++;
                    addedSongs += validSongs.length;
                } else {
                    const existingKeys = new Set(userPlaylistsData[existingIdx].songs.map(s => getSongKey(s)));
                    validSongs.forEach(s => {
                        const key = getSongKey(s);
                        if (key && !existingKeys.has(key)) {
                            userPlaylistsData[existingIdx].songs.push(s);
                            existingKeys.add(key);
                            addedSongs++;
                        }
                    });
                }
            });

            saveUserPlaylists();
            if (addedPlaylists === 0 && addedSongs === 0) {
                UI.showToast('Semua playlist/lagu sudah ada sebelumnya.', 'info');
            } else {
                UI.showToast(`Restore berhasil: +${addedPlaylists} playlist, +${addedSongs} lagu!`, 'success');
            }
        } catch (err) {
            console.error('Import playlist error:', err);
            UI.showToast('Gagal membaca file JSON backup.', 'error');
        }
    };

    const openUserPlaylist = (playlistName) => {
        const playlist = userPlaylistsData.find(p => p.name === playlistName);
        if (playlist) {
            UI.renderPlaylistPage(playlistName, playlist.songs);
            syncHighlightCurrentSong();
        } else {
            UI.showToast('Playlist tidak ditemukan.', 'error');
        }
    };

    const setupPlaylistListeners = () => {
        const modal = document.getElementById('playlist-modal');
        const btnClose = document.getElementById('close-modal');
        const form = document.getElementById('playlist-form');
        const lyricsModal = document.getElementById('lyrics-modal');
        const btnCloseLyrics = document.getElementById('close-lyrics-modal');
        const addYtModal = document.getElementById('add-yt-modal');
        const btnCloseAddYt = document.getElementById('close-add-yt-modal');
        const addYtForm = document.getElementById('add-yt-form');
        const importInput = document.getElementById('import-playlists-input');

        if (btnClose && modal) {
            btnClose.addEventListener('click', () => modal.classList.add('hidden'));
        }

        if (btnCloseLyrics && lyricsModal) {
            btnCloseLyrics.addEventListener('click', () => lyricsModal.classList.add('hidden'));
        }

        if (btnCloseAddYt && addYtModal) {
            btnCloseAddYt.addEventListener('click', () => addYtModal.classList.add('hidden'));
        }

        if (importInput) {
            importInput.addEventListener('change', async (e) => {
                const file = e.target.files?.[0];
                await importPlaylistsJSON(file);
                importInput.value = '';
            });
        }

        window.addEventListener('click', (e) => {
            if (e.target === modal) modal.classList.add('hidden');
            if (e.target === lyricsModal) lyricsModal.classList.add('hidden');
            if (e.target === addYtModal) addYtModal.classList.add('hidden');
        });

        // === LIVE PREVIEW & SUBMIT MODAL TAMBAH LAGU YOUTUBE ===
        const ytLinkInput = document.getElementById('yt-track-link');
        const ytTitleInput = document.getElementById('yt-track-title');
        const ytArtistInput = document.getElementById('yt-track-artist');
        const ytPinInput = document.getElementById('yt-track-pin');
        const ytPreviewCard = document.getElementById('yt-preview-card');
        const ytPreviewThumb = document.getElementById('yt-preview-thumb');
        const ytPreviewStatus = document.getElementById('yt-preview-status');
        const ytPreviewTitle = document.getElementById('yt-preview-title');
        const ytPreviewArtist = document.getElementById('yt-preview-artist');

        let previewDebounce;
        let previewReqId = 0;

        if (ytLinkInput && ytPreviewCard) {
            ytLinkInput.addEventListener('input', () => {
                clearTimeout(previewDebounce);
                const videoId = extractYouTubeId(ytLinkInput.value.trim());
                if (!videoId) {
                    ytPreviewCard.classList.add('hidden');
                    return;
                }

                ytPreviewCard.classList.remove('hidden');
                ytPreviewThumb.src = `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`;
                ytPreviewStatus.textContent = 'Mengambil info dari YouTube...';
                ytPreviewTitle.textContent = '';
                ytPreviewArtist.textContent = '';

                previewDebounce = setTimeout(async () => {
                    const reqId = ++previewReqId;
                    const oembed = await API.fetchOEmbedData(videoId);
                    if (reqId !== previewReqId) return;

                    if (oembed && oembed.title) {
                        ytPreviewStatus.textContent = 'Siap disimpan ke Brich Cloud';
                        ytPreviewTitle.textContent = oembed.title;
                        ytPreviewArtist.textContent = oembed.author_name || 'YouTube';
                        if (oembed.thumbnail_url) ytPreviewThumb.src = oembed.thumbnail_url;
                        if (ytTitleInput) ytTitleInput.value = oembed.title;
                        if (ytArtistInput) ytArtistInput.value = oembed.author_name || '';
                    } else {
                        ytPreviewStatus.textContent = 'Info otomatis tidak tersedia (isi judul manual)';
                    }
                }, 350);
            });
        }

        if (addYtForm) {
            addYtForm.addEventListener('submit', async (e) => {
                e.preventDefault();
                const url = ytLinkInput.value.trim();
                const title = ytTitleInput.value.trim();
                const artist = ytArtistInput.value.trim();
                const pin = ytPinInput.value.trim();
                const submitBtn = addYtForm.querySelector('.submit-btn');

                if (!extractYouTubeId(url)) {
                    UI.showToast('Link YouTube tidak valid!', 'error');
                    return;
                }
                if (!pin) {
                    UI.showToast('Masukkan PIN Admin terlebih dahulu.', 'error');
                    return;
                }

                const originalText = submitBtn.textContent;
                submitBtn.textContent = 'Menyimpan...';
                submitBtn.disabled = true;

                try {
                    const savedTrack = await API.addYouTubeTrack({ pin, url, title, artist });
                    sessionStorage.setItem('musiklo_admin_pin', pin);

                    koleksiData = [
                        savedTrack,
                        ...koleksiData.filter(s => s.videoId !== savedTrack.videoId)
                    ];
                    dataVersion++;
                    goHome();

                    addYtForm.reset();
                    if (ytPreviewCard) ytPreviewCard.classList.add('hidden');
                    if (addYtModal) addYtModal.classList.add('hidden');
                    UI.showToast(`"${UI.decodeHtml(savedTrack.title)}" tersimpan di Brich Cloud!`, 'success');
                } catch (err) {
                    console.error(err);
                    if (String(err.message || '').toLowerCase().includes('pin')) {
                        sessionStorage.removeItem('musiklo_admin_pin');
                        if (ytPinInput) {
                            ytPinInput.value = '';
                            ytPinInput.focus();
                        }
                    }
                    UI.showToast(err.message || 'Gagal menyimpan lagu.', 'error');
                } finally {
                    submitBtn.textContent = originalText;
                    submitBtn.disabled = false;
                }
            });
        }

        if (form) {
            form.addEventListener('submit', async (e) => {
                e.preventDefault();

                const nameInput = document.getElementById('playlist-name');
                const linkInput = document.getElementById('playlist-link');
                const submitBtn = form.querySelector('.submit-btn');

                let name = nameInput.value.trim();
                const link = linkInput.value.trim();

                if (!link) return;

                const upsertSongsToPlaylist = (targetName, songsToAdd) => {
                    const playlistIndex = userPlaylistsData.findIndex(p => p.name === targetName);
                    if (playlistIndex === -1) {
                        userPlaylistsData.push({ name: targetName, songs: [...songsToAdd] });
                        UI.showToast(`Playlist "${targetName}" dibuat (${songsToAdd.length} lagu)!`, 'success');
                    } else {
                        const existingKeys = new Set(userPlaylistsData[playlistIndex].songs.map(s => getSongKey(s)));
                        let added = 0;
                        songsToAdd.forEach(song => {
                            const key = getSongKey(song);
                            if (key && !existingKeys.has(key)) {
                                userPlaylistsData[playlistIndex].songs.push(song);
                                existingKeys.add(key);
                                added++;
                            }
                        });
                        if (added === 0) {
                            UI.showToast(`Lagu sudah ada di playlist "${targetName}".`, 'info');
                        } else {
                            UI.showToast(`+${added} lagu ditambahkan ke "${targetName}"!`, 'success');
                        }
                    }
                };

                // 1. Jika klik cepat (+) dari lagu yang sedang diputar
                const quickMatch =
                    pendingQuickAddSong &&
                    (pendingQuickAddSong.audioUrl === link ||
                        (pendingQuickAddSong.videoId && link.includes(pendingQuickAddSong.videoId)));

                if (quickMatch) {
                    if (!name) {
                        UI.showToast('Masukkan nama playlist terlebih dahulu.', 'error');
                        return;
                    }
                    upsertSongsToPlaylist(name, [pendingQuickAddSong]);
                    pendingQuickAddSong = null;
                    saveUserPlaylists();
                    form.reset();
                    modal.classList.add('hidden');
                    return;
                }

                const brichToken = extractBrichShareToken(link);
                const videoId = extractYouTubeId(link);
                const isDirectAudio = /\.(mp3|m4a|aac|ogg|opus|wav|flac)(\?.*)?$/i.test(link);

                if (!brichToken && !videoId && !isDirectAudio) {
                    UI.showToast('Gunakan Share Link Brich Cloud (/s/...), link YouTube, atau link audio (.mp3/.m4a)!', 'error');
                    return;
                }

                if (!brichToken && !name) {
                    UI.showToast('Masukkan nama playlist terlebih dahulu.', 'error');
                    return;
                }

                const originalBtnText = submitBtn.textContent;
                submitBtn.textContent = 'Memproses...';
                submitBtn.disabled = true;

                try {
                    if (brichToken) {
                        const brichData = await API.fetchBrichCatalog(brichToken);
                        if (!brichData.configured) {
                            UI.showToast('BRICH_CLOUD_URL belum dikonfigurasi di server.', 'error');
                            return;
                        }
                        const tracks = Array.isArray(brichData.tracks) ? brichData.tracks : [];
                        if (tracks.length === 0) {
                            UI.showToast('Tidak ada file audio ditemukan di tautan Brich Cloud tersebut.', 'error');
                            return;
                        }
                        const targetName = name || brichData.folderName || 'Brich Cloud';
                        upsertSongsToPlaylist(targetName, tracks);
                    } else if (videoId) {
                        const oembed = await API.fetchOEmbedData(videoId);
                        const title = oembed?.title || 'Lagu Baru';
                        const artist = oembed?.author_name || 'Unknown Artist';
                        const thumbnailUrl = oembed?.thumbnail_url || `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`;
                        upsertSongsToPlaylist(name, [{ videoId, title, artist, thumbnailUrl }]);
                    } else if (isDirectAudio) {
                        const fileTitle = decodeURIComponent(link.split('/').pop().split('?')[0]).replace(/\.[^.]+$/, '') || 'Audio';
                        upsertSongsToPlaylist(name, [{
                            id: `url:${link}`,
                            sourceType: 'direct-audio',
                            title: fileTitle,
                            artist: 'Audio URL',
                            audioUrl: link,
                            thumbnailUrl: './icons/icon.svg'
                        }]);
                    }

                    pendingQuickAddSong = null;
                    saveUserPlaylists();
                    form.reset();
                    modal.classList.add('hidden');
                } catch (err) {
                    console.error(err);
                    UI.showToast(err.message || 'Terjadi kesalahan saat menyimpan playlist.', 'error');
                } finally {
                    submitBtn.textContent = originalBtnText;
                    submitBtn.disabled = false;
                }
            });
        }
    };

    const setupGlobalListeners = () => {
        // Listener Pencarian
        const searchInputs = [document.getElementById('search-input-desktop'), document.getElementById('search-input-mobile')];
        searchInputs.forEach(input => {
            if (input) {
                input.addEventListener('keyup', (e) => {
                    if (e.key === 'Enter') handleSearch(e.target.value);
                });
            }
        });

        // Tombol Search Mobile
        const btnSearchMobile = document.getElementById('search-button-mobile');
        if (btnSearchMobile) {
            btnSearchMobile.addEventListener('click', () => {
                const input = document.getElementById('search-input-mobile');
                if (input) handleSearch(input.value);
            });
        }

        // Logo klik Desktop & Mobile (Balik ke Home tanpa refetch API)
        document.querySelectorAll('.logo a, .logo-desktop a').forEach(logo => {
            logo.addEventListener('click', (e) => {
                e.preventDefault();
                goHome();
            });
        });

        // Navigasi Mobile
        const mobileNav = document.querySelector('.mobile-nav');
        if (mobileNav) {
            mobileNav.addEventListener('click', (e) => {
                e.preventDefault();
                const target = e.target.closest('li');
                if (!target) return;

                mobileNav.querySelectorAll('li').forEach(li => li.classList.remove('active'));
                target.classList.add('active');

                const page = target.dataset.page;
                if (page === 'home') {
                    goHome();
                } else if (page === 'discover') {
                    UI.renderDiscoverPage();
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                } else if (page === 'library') {
                    UI.renderLibraryPage(userPlaylistsData);
                } else if (page === 'search') {
                    const input = document.getElementById('search-input-mobile');
                    if (input) input.focus();
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                }
            });
        }

        // Fitur Auto-Hide Navigasi Mobile saat Scroll (passive + threshold anti-flicker)
        let lastScrollY = window.scrollY;
        window.addEventListener('scroll', () => {
            const nav = document.querySelector('.mobile-nav');
            if (!nav) return;

            const currentScrollY = window.scrollY;
            if (currentScrollY < 0) return; // Abaikan overscroll iOS

            const delta = currentScrollY - lastScrollY;
            if (Math.abs(delta) < 10) return;

            if (delta > 0 && currentScrollY > 50) {
                nav.classList.add('nav-hidden');
            } else {
                nav.classList.remove('nav-hidden');
            }

            lastScrollY = currentScrollY;
        }, { passive: true });
    };

    // === 6. CUSTOM MODAL HELPER ===
    const showConfirmModal = (title, message, onConfirm) => {
        const modal = document.getElementById('confirm-modal');
        const titleEl = document.getElementById('confirm-title');
        const msgEl = document.getElementById('confirm-message');
        const yesBtn = document.getElementById('confirm-yes-btn');
        const cancelBtn = document.getElementById('confirm-cancel-btn');

        if (!modal) return;

        titleEl.textContent = title;
        msgEl.textContent = message;
        modal.classList.remove('hidden');

        const newYesBtn = yesBtn.cloneNode(true);
        const newCancelBtn = cancelBtn.cloneNode(true);
        yesBtn.parentNode.replaceChild(newYesBtn, yesBtn);
        cancelBtn.parentNode.replaceChild(newCancelBtn, cancelBtn);

        newYesBtn.addEventListener('click', () => {
            modal.classList.add('hidden');
            onConfirm();
        });

        newCancelBtn.addEventListener('click', () => {
            modal.classList.add('hidden');
        });

        modal.onclick = (e) => {
            if (e.target === modal) modal.classList.add('hidden');
        };
    };

    // === 7. GLOBAL DELEGATION (Menangani klik di elemen dinamis) ===
    document.body.addEventListener('click', (e) => {
        // 1. Tombol Buat Playlist (Desktop & Mobile)
        if (e.target.closest('#create-playlist-btn') || e.target.closest('#create-playlist-btn-mobile')) {
            e.preventDefault();
            pendingQuickAddSong = null;
            const form = document.getElementById('playlist-form');
            if (form) form.reset();
            const modal = document.getElementById('playlist-modal');
            if (modal) modal.classList.remove('hidden');
            return;
        }

        // 1A. Tombol Tambah Lagu YouTube ke Brich Cloud
        if (e.target.closest('.add-yt-track-btn')) {
            e.preventDefault();
            const addYtModal = document.getElementById('add-yt-modal');
            const addYtForm = document.getElementById('add-yt-form');
            const ytPreviewCard = document.getElementById('yt-preview-card');
            const ytPinInput = document.getElementById('yt-track-pin');
            const ytLinkInput = document.getElementById('yt-track-link');
            if (addYtForm) addYtForm.reset();
            if (ytPreviewCard) ytPreviewCard.classList.add('hidden');
            const savedPin = sessionStorage.getItem('musiklo_admin_pin');
            if (savedPin && ytPinInput) ytPinInput.value = savedPin;
            if (addYtModal) addYtModal.classList.remove('hidden');
            if (ytLinkInput) ytLinkInput.focus();
            return;
        }

        // 1B. Quick-Add Lagu Sedang Diputar ke Playlist (Desktop + & Mobile +)
        if (e.target.closest('#add-current-to-playlist-btn') || e.target.closest('#add-current-mobile-btn')) {
            e.preventDefault();
            const currentSong = player.getCurrentSong();
            if (!currentSong) {
                UI.showToast('Putar lagu terlebih dahulu untuk disimpan ke playlist.', 'info');
                return;
            }
            openPlaylistModalWithSong(currentSong);
            return;
        }

        // 1C. Backup & Restore Playlist JSON
        if (e.target.closest('#export-playlists-btn') || e.target.closest('#export-playlists-btn-mobile')) {
            e.preventDefault();
            exportPlaylistsJSON();
            return;
        }
        if (e.target.closest('#import-playlists-btn') || e.target.closest('#import-playlists-btn-mobile')) {
            e.preventDefault();
            document.getElementById('import-playlists-input')?.click();
            return;
        }

        // 1D. Modal Lirik Mobile
        if (e.target.closest('#lyrics-button-mobile')) {
            e.preventDefault();
            const lyricsModal = document.getElementById('lyrics-modal');
            if (lyricsModal) lyricsModal.classList.remove('hidden');
            return;
        }

        // 1E. Klik Tag Genre di Sidebar Kanan
        const tagEl = e.target.closest('.tag');
        if (tagEl && tagEl.dataset.query) {
            document.querySelectorAll('.tags-container .tag').forEach(t => t.classList.remove('active'));
            tagEl.classList.add('active');
            handleSearch(tagEl.dataset.query);
            return;
        }

        // 1F. Klik Discover Card (Mood / Genre)
        const discoverCard = e.target.closest('.discover-card');
        if (discoverCard && discoverCard.dataset.query) {
            handleSearch(discoverCard.dataset.query);
            return;
        }

        // 1G. Klik Item Riwayat "Played" di Sidebar Kanan
        const playedItem = e.target.closest('.played-item');
        if (playedItem) {
            const idx = parseInt(playedItem.dataset.historyIndex, 10);
            if (!Number.isNaN(idx)) handleSongClick(idx, 'history');
            return;
        }

        // 1H. Klik "See all" Riwayat Putar
        if (e.target.closest('#see-all-played-link')) {
            e.preventDefault();
            setDesktopActiveNav('history');
            UI.renderHistoryPage(playedHistory);
            syncHighlightCurrentSong();
            return;
        }

        // 1I. Bersihkan Riwayat Putar
        if (e.target.closest('#clear-history-btn')) {
            e.preventDefault();
            showConfirmModal(
                'Bersihkan Riwayat',
                'Hapus seluruh riwayat lagu yang pernah diputar?',
                () => {
                    playedHistory = [];
                    saveHistory();
                    UI.renderHistoryPage(playedHistory);
                    UI.showToast('Riwayat putar dibersihkan.', 'info');
                }
            );
            return;
        }

        // 2. Klik Playlist di Sidebar Desktop
        const desktopPlaylistLink = e.target.closest('.user-playlist-link');
        if (desktopPlaylistLink) {
            e.preventDefault();
            openUserPlaylist(desktopPlaylistLink.dataset.name);
            return;
        }

        // 3. Klik Playlist di Mobile Library
        const mobilePlaylistLink = e.target.closest('.user-playlist-link-mobile');
        if (mobilePlaylistLink) {
            e.preventDefault();
            openUserPlaylist(mobilePlaylistLink.dataset.name);
            window.scrollTo({ top: 0, behavior: 'smooth' });
            return;
        }

        // 4. Delete Playlist (Desktop & Mobile)
        const btnDeletePlaylist = e.target.closest('#delete-playlist-btn') || e.target.closest('#delete-playlist-btn-mobile');
        if (btnDeletePlaylist) {
            e.preventDefault();
            const currentName = btnDeletePlaylist.dataset.playlistName;
            if (currentName) {
                showConfirmModal(
                    'Hapus Playlist',
                    `Yakin ingin menghapus playlist "${currentName}"?`,
                    () => {
                        userPlaylistsData = userPlaylistsData.filter(p => p.name !== currentName);
                        saveUserPlaylists();
                        UI.showToast(`Playlist "${currentName}" dihapus.`, 'info');
                        goHome();
                    }
                );
            }
            return;
        }

        // 5. Tombol Back di Mobile Playlist
        if (e.target.closest('#back-to-library-btn')) {
            e.preventDefault();
            UI.renderLibraryPage(userPlaylistsData);
            return;
        }

        // 6. Tombol Back di Desktop Playlist (Kembali ke Home)
        if (e.target.closest('#back-to-home-desktop-btn')) {
            e.preventDefault();
            goHome();
            return;
        }

        // 7. Remove Song from Playlist
        const btnRemoveSong = e.target.closest('.remove-song-btn');
        if (btnRemoveSong) {
            e.preventDefault();
            e.stopPropagation();

            const index = parseInt(btnRemoveSong.dataset.index, 10);
            const playlistName = btnRemoveSong.dataset.playlist.slice('user-playlist-'.length);

            showConfirmModal(
                'Hapus Lagu',
                'Hapus lagu ini dari playlist?',
                () => {
                    const playlistIndex = userPlaylistsData.findIndex(p => p.name === playlistName);
                    if (playlistIndex !== -1) {
                        userPlaylistsData[playlistIndex].songs.splice(index, 1);
                        saveUserPlaylists();
                        UI.renderPlaylistPage(playlistName, userPlaylistsData[playlistIndex].songs);
                        syncHighlightCurrentSong();
                        UI.showToast('Lagu dihapus dari playlist.', 'info');
                    }
                }
            );
            return;
        }

        // 8. Klik Ikon Volume (Mute / Unmute)
        if (e.target.closest('#volume-icon')) {
            const isMuted = player.toggleMute();
            const volumeBar = document.getElementById('volume-bar');
            if (volumeBar) volumeBar.value = isMuted ? 0 : player.volume;
            updateVolumeIcon(player.volume, isMuted);
            return;
        }

        // 9. Tombol Player & Show All / Hide
        const btnTarget = e.target.closest('button');
        if (btnTarget) {
            if (
                btnTarget.classList.contains('remove-song-btn') ||
                btnTarget.id.includes('delete-playlist') ||
                btnTarget.id.includes('confirm-') ||
                btnTarget.id.includes('back-to-')
            ) return;

            const id = btnTarget.id;
            if (id.includes('play-pause')) {
                player.togglePlay();
            } else if (id.includes('next')) {
                player.next();
            } else if (id.includes('prev')) {
                player.prev();
            } else if (id.includes('shuffle')) {
                const isShuffle = player.toggleShuffle();
                document.querySelectorAll('#shuffle-button, #shuffle-button-mobile').forEach(btn => {
                    btn.classList.toggle('active', isShuffle);
                });
                UI.showToast(isShuffle ? 'Mode Acak aktif' : 'Mode Acak nonaktif', 'info');
            } else if (id.includes('repeat')) {
                const mode = player.toggleRepeat();
                document.querySelectorAll('#repeat-button, #repeat-button-mobile').forEach(btn => {
                    const icon = btn.querySelector('i');
                    btn.classList.remove('active');
                    if (icon) icon.className = 'fas fa-redo';
                    if (mode === 'all') {
                        btn.classList.add('active');
                    } else if (mode === 'one') {
                        btn.classList.add('active');
                        if (icon) icon.className = 'fas fa-1';
                    }
                });
                const modeLabel = mode === 'one' ? 'Ulangi 1 Lagu' : mode === 'all' ? 'Ulangi Semua' : 'Ulangi Nonaktif';
                UI.showToast(modeLabel, 'info');
            }

            if (btnTarget.classList.contains('show-all-button')) {
                const section = btnTarget.closest('section');
                section.querySelectorAll('.song-item-grid.hidden').forEach(el => el.classList.remove('hidden'));
                btnTarget.classList.add('hidden');
                section.querySelector('.hide-button')?.classList.remove('hidden');
            } else if (btnTarget.classList.contains('hide-button')) {
                const section = btnTarget.closest('section');
                section.querySelectorAll('.song-item-grid').forEach((el, idx) => {
                    if (idx >= 5) el.classList.add('hidden');
                });
                btnTarget.classList.add('hidden');
                section.querySelector('.show-all-button')?.classList.remove('hidden');
            }
            return;
        }

        // 10. Lirik Toggle
        if (e.target.closest('.lyrics-header')) {
            UI.DOM.lyricsSection.classList.toggle('active');
            return;
        }

        // 11. Sidebar Navigation (Desktop)
        const sidebarLink = e.target.closest('.main-nav li a');
        if (sidebarLink) {
            e.preventDefault();
            const li = sidebarLink.parentElement;
            const navKey = li.dataset.nav;
            if (navKey === 'home') {
                goHome();
            } else if (navKey === 'discover') {
                setDesktopActiveNav('discover');
                UI.renderDiscoverPage();
            } else if (navKey === 'history') {
                setDesktopActiveNav('history');
                UI.renderHistoryPage(playedHistory);
                syncHighlightCurrentSong();
            }
            return;
        }

        // 12. Klik Lagu di Grid
        const songItem = e.target.closest('.song-item-grid');
        if (songItem) {
            const index = parseInt(songItem.dataset.index, 10);
            const source = songItem.dataset.playlist;
            handleSongClick(index, source);
        }
    });

    // Progress Bar Scrubbing (tahan update interval saat user drag slider)
    const startSeek = (e) => {
        if (e.target.id && e.target.id.includes('progress-bar')) isSeeking = true;
    };
    const endSeek = (e) => {
        if (isSeeking && e.target.id && e.target.id.includes('progress-bar')) {
            player.seekTo(e.target.value);
            isSeeking = false;
        }
    };
    document.body.addEventListener('pointerdown', startSeek);
    document.body.addEventListener('pointerup', endSeek);
    document.body.addEventListener('pointercancel', () => { isSeeking = false; });

    // Input Range (Progress & Volume) Listener
    document.body.addEventListener('input', (e) => {
        if (e.target.id.includes('progress-bar')) {
            if (!isSeeking) player.seekTo(e.target.value);
        } else if (e.target.id.includes('volume-bar')) {
            const val = Number(e.target.value);
            player.setVolume(val);
            updateVolumeIcon(val, val === 0);
        }
    });
    document.body.addEventListener('change', (e) => {
        if (e.target.id.includes('progress-bar')) {
            player.seekTo(e.target.value);
            isSeeking = false;
        }
    });

    // === 7B. KEYBOARD SHORTCUTS (Desktop) ===
    document.addEventListener('keydown', (e) => {
        // Escape selalu menutup modal yang sedang terbuka
        if (e.key === 'Escape') {
            ['playlist-modal', 'add-yt-modal', 'lyrics-modal', 'confirm-modal'].forEach(id => {
                document.getElementById(id)?.classList.add('hidden');
            });
            return;
        }

        // Abaikan shortcut saat user sedang mengetik di input/textarea atau modal terbuka
        const tag = e.target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || e.target.isContentEditable) return;
        if (document.querySelector('.modal:not(.hidden)')) return;
        if (e.ctrlKey || e.metaKey || e.altKey) return;

        if (e.code === 'Space') {
            e.preventDefault();
            player.togglePlay();
        } else if (e.key === 'ArrowRight') {
            e.preventDefault();
            player.seekBy(5);
        } else if (e.key === 'ArrowLeft') {
            e.preventDefault();
            player.seekBy(-5);
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            const nextVol = Math.min(100, player.volume + 10);
            player.setVolume(nextVol);
            const volBar = document.getElementById('volume-bar');
            if (volBar) volBar.value = nextVol;
            updateVolumeIcon(nextVol, false);
        } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            const nextVol = Math.max(0, player.volume - 10);
            player.setVolume(nextVol);
            const volBar = document.getElementById('volume-bar');
            if (volBar) volBar.value = nextVol;
            updateVolumeIcon(nextVol, nextVol === 0);
        } else if (e.key === 'm' || e.key === 'M') {
            const isMuted = player.toggleMute();
            const volBar = document.getElementById('volume-bar');
            if (volBar) volBar.value = isMuted ? 0 : player.volume;
            updateVolumeIcon(player.volume, isMuted);
        } else if (e.key === 'n' || e.key === 'N') {
            player.next();
        } else if (e.key === 'p' || e.key === 'P') {
            player.prev();
        } else if (e.key === '/') {
            e.preventDefault();
            const searchDesktop = document.getElementById('search-input-desktop');
            const searchMobile = document.getElementById('search-input-mobile');
            const targetInput = (window.innerWidth >= 1024 ? searchDesktop : searchMobile) || searchDesktop || searchMobile;
            if (targetInput) targetInput.focus();
        }
    });

    // === 8. JALANKAN APLIKASI ===
    setupGlobalListeners();
    setupPlaylistListeners();
    setupMediaSession();
    initApp();

    // Register Service Worker for PWA
    if ('serviceWorker' in navigator) {
        window.addEventListener('load', () => {
            navigator.serviceWorker.register('./sw.js')
                .then(registration => {
                    console.log('ServiceWorker registration successful with scope: ', registration.scope);
                })
                .catch(err => {
                    console.log('ServiceWorker registration failed: ', err);
                });
        });
    }
});