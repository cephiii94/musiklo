// app.js
import { ThemeManager } from './js/theme.js';
import { MusicPlayer } from './js/player.js';
import * as UI from './js/ui.js';
import * as API from './js/api.js';
import { extractYouTubeId, extractBrichShareToken, getSongKey } from './js/utils.js';

// === 1. INISIALISASI ===
document.addEventListener('DOMContentLoaded', () => {
    // Jalankan Theme & Wallpaper Manager
    const themeManager = new ThemeManager({ onNotify: UI.showToast });

    // State Global Sederhana
    let brichCatalog = { configured: false, folderName: 'Brich Cloud', hasSubfolders: false, albums: [], tracks: [] };
    let brichViewMode = 'albums';
    let topChartsData = [];
    let koleksiData = [];
    let currentSearchResults = [];
    let userPlaylistsData = [];
    let playedHistory = [];
    let isInitialDataLoaded = false;
    let pendingQuickAddSong = null;
    let currentOpenPlaylistName = null;
    let renameTargetPlaylist = null;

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
                album: UI.decodeHtml(song.albumName || '') || 'Musiklo',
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
            ...(song.albumName ? { albumName: song.albumName } : {}),
            ...(song.bandName ? { bandName: song.bandName } : {}),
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
        currentOpenPlaylistName = null;
        setDesktopActiveNav('home');
        if (isInitialDataLoaded) {
            UI.renderHomePage(topChartsData, koleksiData, brichCatalog, brichViewMode);
            syncHighlightCurrentSong();
        } else {
            initApp();
        }
    };

    const openBrichAlbum = (albumId) => {
        const album = (brichCatalog.albums || []).find(a => a.id === albumId);
        if (!album) return;
        const songs = brichCatalog.tracks.filter(t => (t.albumKey || '__root__') === albumId);
        currentOpenPlaylistName = null;
        UI.renderBrichAlbumPage(album, songs);
        syncHighlightCurrentSong();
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
                hasSubfolders: Boolean(brichRes.value.hasSubfolders),
                albums: Array.isArray(brichRes.value.albums) ? brichRes.value.albums : [],
                tracks: Array.isArray(brichRes.value.tracks) ? brichRes.value.tracks : []
            };
        } else {
            brichCatalog = { configured: false, folderName: 'Brich Cloud', hasSubfolders: false, albums: [], tracks: [] };
        }

        topChartsData = (topChartsRes.status === 'fulfilled' && Array.isArray(topChartsRes.value))
            ? topChartsRes.value
            : [];
        koleksiData = (koleksiRes.status === 'fulfilled' && Array.isArray(koleksiRes.value))
            ? koleksiRes.value
            : [];

        isInitialDataLoaded = true;
        dataVersion++;

        UI.renderHomePage(topChartsData, koleksiData, brichCatalog, brichViewMode);
        syncHighlightCurrentSong();
    };

    const getPlaylistBySource = (source) => {
        if (source === 'brich') return brichCatalog.tracks;
        if (source && source.startsWith('brich-album:')) {
            const albumId = source.slice('brich-album:'.length);
            return brichCatalog.tracks.filter(t => (t.albumKey || '__root__') === albumId);
        }
        if (source === 'topcharts') return topChartsData;
        if (source === 'koleksi') return koleksiData;
        if (source === 'search') return currentSearchResults;
        if (source === 'history') return playedHistory;
        if (source && source.startsWith('user-playlist-')) {
            const playlistName = source.slice('user-playlist-'.length);
            const target = userPlaylistsData.find(p => p.name === playlistName);
            return target ? target.songs : [];
        }
        return [];
    };

    // Fungsi Handle Klik Lagu
    const handleSongClick = (index, source) => {
        const playlistToLoad = getPlaylistBySource(source);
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
            const hay = `${UI.decodeHtml(song.title)} ${UI.decodeHtml(song.artist)} ${song.albumName || ''} ${song.bandName || ''}`.toLowerCase();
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

        const artistText = UI.decodeHtml(song.artist);
        const albumText = UI.decodeHtml(song.albumName || '');
        const artistAlbumText = (albumText && albumText.toLowerCase() !== artistText.toLowerCase())
            ? `${artistText} • ${albumText}`
            : artistText;

        setText('#current-track-title, #current-track-title-mobile, #now-playing-card-title', UI.decodeHtml(song.title));
        setText('#current-track-artist, #current-track-artist-mobile, #now-playing-card-artist', artistAlbumText);
        setSrc('#current-track-art, #current-track-art-mobile, #now-playing-card-art', song.thumbnailUrl);
        themeManager.updateDynamicArtwork(song.thumbnailUrl);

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
                    if (el) {
                        el.value = percent;
                        el.style.setProperty('--progress-pct', `${percent.toFixed(2)}%`);
                    }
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
            userPlaylistsData.forEach((playlist, idx) => {
                const li = document.createElement('li');
                const a = document.createElement('a');
                a.href = '#';
                a.className = 'user-playlist-link';
                a.dataset.name = playlist.name;

                const icon = document.createElement('i');
                icon.className = 'fas fa-list-music';

                a.appendChild(icon);
                a.appendChild(document.createTextNode(` ${playlist.name}`));

                const menuBtn = document.createElement('button');
                menuBtn.type = 'button';
                menuBtn.className = 'playlist-item-menu-btn';
                menuBtn.dataset.playlistName = playlist.name;
                menuBtn.dataset.playlistIndex = String(idx);
                menuBtn.title = 'Opsi Playlist';
                menuBtn.setAttribute('aria-label', 'Opsi Playlist');
                menuBtn.innerHTML = '<i class="fas fa-ellipsis-vertical"></i>';

                li.appendChild(a);
                li.appendChild(menuBtn);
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

    const refreshMobileLibraryIfOpen = () => {
        if (document.querySelector('.library-section-mobile')) {
            UI.renderLibraryPage(userPlaylistsData);
        }
    };

    const openUserPlaylist = (playlistName) => {
        const playlist = userPlaylistsData.find(p => p.name === playlistName);
        if (playlist) {
            currentOpenPlaylistName = playlistName;
            UI.renderPlaylistPage(playlistName, playlist.songs);
            syncHighlightCurrentSong();
        } else {
            UI.showToast('Playlist tidak ditemukan.', 'error');
        }
    };

    const openRenamePlaylistModal = (playlistName) => {
        const renameModal = document.getElementById('rename-playlist-modal');
        const renameInput = document.getElementById('rename-playlist-input');
        if (!renameModal || !renameInput) return;
        renameTargetPlaylist = playlistName;
        renameInput.value = playlistName;
        renameModal.classList.remove('hidden');
        renameInput.focus();
        renameInput.select();
    };

    const confirmDeletePlaylist = (playlistName) => {
        showConfirmModal(
            'Hapus Playlist',
            `Yakin ingin menghapus playlist "${playlistName}"?`,
            () => {
                userPlaylistsData = userPlaylistsData.filter(p => p.name !== playlistName);
                saveUserPlaylists();
                UI.showToast(`Playlist "${playlistName}" dihapus.`, 'info');
                if (currentOpenPlaylistName === playlistName) {
                    currentOpenPlaylistName = null;
                    if (window.innerWidth < 1024) {
                        UI.renderLibraryPage(userPlaylistsData);
                    } else {
                        goHome();
                    }
                } else {
                    refreshMobileLibraryIfOpen();
                }
            }
        );
    };

    const movePlaylistInList = (playlistName, direction) => {
        const idx = userPlaylistsData.findIndex(p => p.name === playlistName);
        const targetIdx = idx + direction;
        if (idx === -1 || targetIdx < 0 || targetIdx >= userPlaylistsData.length) return;
        const [moved] = userPlaylistsData.splice(idx, 1);
        userPlaylistsData.splice(targetIdx, 0, moved);
        saveUserPlaylists();
        refreshMobileLibraryIfOpen();
        UI.showToast(`Urutan playlist "${playlistName}" diperbarui.`, 'info');
    };

    const sortPlaylistSongs = (playlistName, sortType) => {
        const playlist = userPlaylistsData.find(p => p.name === playlistName);
        if (!playlist || playlist.songs.length < 2) return;

        const cleanStr = (v) => UI.decodeHtml(v || '').toLowerCase();
        let label = '';

        if (sortType === 'title-asc') {
            playlist.songs.sort((a, b) => cleanStr(a.title).localeCompare(cleanStr(b.title), 'id'));
            label = 'Judul A → Z';
        } else if (sortType === 'title-desc') {
            playlist.songs.sort((a, b) => cleanStr(b.title).localeCompare(cleanStr(a.title), 'id'));
            label = 'Judul Z → A';
        } else if (sortType === 'artist-asc') {
            playlist.songs.sort((a, b) =>
                cleanStr(a.artist).localeCompare(cleanStr(b.artist), 'id') ||
                cleanStr(a.title).localeCompare(cleanStr(b.title), 'id')
            );
            label = 'Artis A → Z';
        } else if (sortType === 'reverse') {
            playlist.songs.reverse();
            label = 'Urutan dibalik';
        }

        saveUserPlaylists();
        if (currentOpenPlaylistName === playlistName) {
            UI.renderPlaylistPage(playlistName, playlist.songs);
            syncHighlightCurrentSong();
        }
        UI.showToast(`Playlist diurutkan: ${label}`, 'success');
    };

    const moveSongInPlaylist = (playlistName, fromIdx, toIdx) => {
        const playlist = userPlaylistsData.find(p => p.name === playlistName);
        if (!playlist) return;
        if (fromIdx < 0 || fromIdx >= playlist.songs.length || toIdx < 0 || toIdx >= playlist.songs.length || fromIdx === toIdx) return;

        const [moved] = playlist.songs.splice(fromIdx, 1);
        playlist.songs.splice(toIdx, 0, moved);
        saveUserPlaylists();
        if (currentOpenPlaylistName === playlistName) {
            UI.renderPlaylistPage(playlistName, playlist.songs);
            syncHighlightCurrentSong();
        }
        UI.showToast(`Urutan "${UI.decodeHtml(moved.title)}" diperbarui.`, 'info');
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
        const renameModal = document.getElementById('rename-playlist-modal');
        const btnCloseRename = document.getElementById('close-rename-modal');
        const renameForm = document.getElementById('rename-playlist-form');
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

        if (btnCloseRename && renameModal) {
            btnCloseRename.addEventListener('click', () => renameModal.classList.add('hidden'));
        }

        if (renameForm) {
            renameForm.addEventListener('submit', (e) => {
                e.preventDefault();
                const input = document.getElementById('rename-playlist-input');
                const newName = (input?.value || '').trim();
                const oldName = renameTargetPlaylist;

                if (!oldName || !newName) return;
                if (newName === oldName) {
                    renameModal?.classList.add('hidden');
                    return;
                }

                const duplicate = userPlaylistsData.some(
                    p => p.name.toLowerCase() === newName.toLowerCase() && p.name !== oldName
                );
                if (duplicate) {
                    UI.showToast(`Playlist "${newName}" sudah ada.`, 'error');
                    return;
                }

                const target = userPlaylistsData.find(p => p.name === oldName);
                if (target) {
                    target.name = newName;
                    if (loadedSource === `user-playlist-${oldName}`) {
                        loadedSource = `user-playlist-${newName}`;
                        player.currentSource = loadedSource;
                    }
                    saveUserPlaylists();
                    if (currentOpenPlaylistName === oldName) {
                        currentOpenPlaylistName = newName;
                        UI.renderPlaylistPage(newName, target.songs);
                        syncHighlightCurrentSong();
                    } else {
                        refreshMobileLibraryIfOpen();
                    }
                    UI.showToast(`Nama playlist diubah menjadi "${newName}".`, 'success');
                }
                renameTargetPlaylist = null;
                renameModal?.classList.add('hidden');
            });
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
            if (e.target === renameModal) renameModal.classList.add('hidden');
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
                const isDirectAudio = /\.(mp3|m4a|mp4|aac|ogg|opus|wav|flac|weba|webm)(\?.*)?$/i.test(link);

                if (!brichToken && !videoId && !isDirectAudio) {
                    UI.showToast('Gunakan Share Link Brich Cloud (/s/...), link YouTube, atau link audio (.mp3/.m4a/.mp4)!', 'error');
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
    const showConfirmModal = (title, message, onConfirm, options = {}) => {
        const modal = document.getElementById('confirm-modal');
        const titleEl = document.getElementById('confirm-title');
        const msgEl = document.getElementById('confirm-message');
        const yesBtn = document.getElementById('confirm-yes-btn');
        const cancelBtn = document.getElementById('confirm-cancel-btn');
        const pinGroup = document.getElementById('confirm-pin-group');
        const pinInput = document.getElementById('confirm-pin-input');

        if (!modal) return;

        const requirePin = Boolean(options.requirePin);

        titleEl.textContent = title;
        msgEl.textContent = message;
        if (pinGroup && pinInput) {
            pinGroup.classList.toggle('hidden', !requirePin);
            pinInput.value = requirePin ? (sessionStorage.getItem('musiklo_admin_pin') || '') : '';
        }

        modal.classList.remove('hidden');

        const newYesBtn = yesBtn.cloneNode(true);
        const newCancelBtn = cancelBtn.cloneNode(true);
        newYesBtn.textContent = options.confirmText || 'Ya, Hapus';
        yesBtn.parentNode.replaceChild(newYesBtn, yesBtn);
        cancelBtn.parentNode.replaceChild(newCancelBtn, cancelBtn);

        if (requirePin && pinInput && !pinInput.value) {
            pinInput.focus();
        }

        newYesBtn.addEventListener('click', () => {
            if (requirePin) {
                const pin = (pinInput?.value || '').trim();
                if (!pin) {
                    UI.showToast('Masukkan PIN Admin terlebih dahulu.', 'error');
                    pinInput?.focus();
                    return;
                }
                modal.classList.add('hidden');
                onConfirm(pin);
            } else {
                modal.classList.add('hidden');
                onConfirm();
            }
        });

        newCancelBtn.addEventListener('click', () => {
            modal.classList.add('hidden');
        });

        modal.onclick = (e) => {
            if (e.target === modal) modal.classList.add('hidden');
        };
    };

    // === 6B. SONG CONTEXT MENU (TITIK TIGA ⋮) ===
    let activeMenuContext = null;

    const closeSongContextMenu = () => {
        document.getElementById('song-context-menu')?.classList.add('hidden');
        document.getElementById('song-menu-backdrop')?.classList.add('hidden');
        activeMenuContext = null;
    };

    const openSongContextMenu = (triggerBtn, index, source) => {
        const menu = document.getElementById('song-context-menu');
        const backdrop = document.getElementById('song-menu-backdrop');
        if (!menu || !backdrop) return;

        const list = getPlaylistBySource(source);
        const song = list[index];
        if (!song) return;

        activeMenuContext = { song, index, source };
        menu.innerHTML = '';

        // Header info lagu
        const header = document.createElement('div');
        header.className = 'song-menu-header';

        const img = document.createElement('img');
        img.src = song.thumbnailUrl || (song.videoId ? `https://img.youtube.com/vi/${song.videoId}/hqdefault.jpg` : './icons/icon.svg');
        img.alt = UI.decodeHtml(song.title);

        const info = document.createElement('div');
        info.className = 'song-menu-header-info';

        const titleP = document.createElement('p');
        titleP.className = 'song-menu-header-title';
        titleP.textContent = UI.decodeHtml(song.title);

        const artistP = document.createElement('p');
        artistP.className = 'song-menu-header-artist';
        artistP.textContent = UI.decodeHtml(song.artist);

        info.appendChild(titleP);
        info.appendChild(artistP);
        header.appendChild(img);
        header.appendChild(info);
        menu.appendChild(header);

        const addMenuBtn = (action, iconClass, label, isDanger = false) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = `song-menu-item${isDanger ? ' danger' : ''}`;
            btn.dataset.menuAction = action;
            const icon = document.createElement('i');
            icon.className = iconClass;
            btn.appendChild(icon);
            btn.appendChild(document.createTextNode(label));
            menu.appendChild(btn);
        };

        addMenuBtn('play-now', 'fas fa-play', 'Putar Sekarang');
        addMenuBtn('play-next', 'fas fa-list-ol', 'Putar Berikutnya');
        addMenuBtn('add-playlist', 'fas fa-plus', 'Tambah ke Playlist');
        if (song.videoId) {
            addMenuBtn('open-yt', 'fab fa-youtube', 'Buka di YouTube');
        }
        addMenuBtn('copy-link', 'fas fa-link', 'Salin Link');

        // Aksi hapus kontekstual
        const isUserPlaylist = source && source.startsWith('user-playlist-');
        const isHistory = source === 'history';
        const isCloudYt = source === 'koleksi' && song.sourceType === 'youtube-cloud' && Boolean(song.videoId);

        if (isUserPlaylist) {
            const dividerSort = document.createElement('div');
            dividerSort.className = 'song-menu-divider';
            menu.appendChild(dividerSort);

            if (index > 1) {
                addMenuBtn('move-song-top', 'fas fa-angles-up', 'Pindah ke Paling Atas');
            }
            if (index > 0) {
                addMenuBtn('move-song-up', 'fas fa-arrow-up', 'Geser Lebih Awal');
            }
            if (index < list.length - 1) {
                addMenuBtn('move-song-down', 'fas fa-arrow-down', 'Geser Lebih Akhir');
            }
        }

        if (isUserPlaylist || isHistory || isCloudYt) {
            const divider = document.createElement('div');
            divider.className = 'song-menu-divider';
            menu.appendChild(divider);

            if (isUserPlaylist) {
                addMenuBtn('remove-playlist', 'fas fa-trash', 'Hapus dari Playlist', true);
            } else if (isHistory) {
                addMenuBtn('remove-history', 'fas fa-trash', 'Hapus dari Riwayat', true);
            } else if (isCloudYt) {
                addMenuBtn('delete-cloud-yt', 'fas fa-trash', 'Hapus dari Koleksi YT', true);
            }
        }

        backdrop.classList.remove('hidden');
        menu.classList.remove('hidden');
        positionContextMenu(menu, triggerBtn);
    };

    const positionContextMenu = (menu, triggerBtn) => {
        if (window.innerWidth < 640) return;
        const rect = triggerBtn.getBoundingClientRect();
        const menuWidth = menu.offsetWidth || 240;
        const menuHeight = menu.offsetHeight || 240;
        const pad = 10;

        let left = rect.right - menuWidth;
        if (left < pad) left = rect.left;
        if (left + menuWidth > window.innerWidth - pad) {
            left = window.innerWidth - menuWidth - pad;
        }

        let top = rect.bottom + 6;
        if (top + menuHeight > window.innerHeight - pad) {
            top = Math.max(pad, rect.top - menuHeight - 6);
        }

        menu.style.left = `${left}px`;
        menu.style.top = `${top}px`;
    };

    const openPlaylistContextMenu = (triggerBtn, playlistName, mode = 'item') => {
        const menu = document.getElementById('song-context-menu');
        const backdrop = document.getElementById('song-menu-backdrop');
        if (!menu || !backdrop) return;

        const idx = userPlaylistsData.findIndex(p => p.name === playlistName);
        if (idx === -1) return;
        const playlist = userPlaylistsData[idx];

        activeMenuContext = { type: 'playlist', playlistName, playlistIndex: idx };
        menu.innerHTML = '';

        // Header info playlist
        const header = document.createElement('div');
        header.className = 'song-menu-header';

        const iconBox = document.createElement('div');
        iconBox.style.cssText = 'width:38px;height:38px;border-radius:0.45rem;background:var(--tertiary-bg);color:var(--accent-primary);display:flex;align-items:center;justify-content:center;flex-shrink:0;';
        iconBox.innerHTML = '<i class="fas fa-list-music"></i>';

        const info = document.createElement('div');
        info.className = 'song-menu-header-info';

        const titleP = document.createElement('p');
        titleP.className = 'song-menu-header-title';
        titleP.textContent = mode === 'sort' ? `Urutkan: ${playlist.name}` : playlist.name;

        const subP = document.createElement('p');
        subP.className = 'song-menu-header-artist';
        subP.textContent = `${playlist.songs.length} Lagu`;

        info.appendChild(titleP);
        info.appendChild(subP);
        header.appendChild(iconBox);
        header.appendChild(info);
        menu.appendChild(header);

        const addBtn = (action, iconClass, label, isDanger = false) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = `song-menu-item${isDanger ? ' danger' : ''}`;
            btn.dataset.menuAction = action;
            const icon = document.createElement('i');
            icon.className = iconClass;
            btn.appendChild(icon);
            btn.appendChild(document.createTextNode(label));
            menu.appendChild(btn);
        };

        const addDivider = () => {
            const d = document.createElement('div');
            d.className = 'song-menu-divider';
            menu.appendChild(d);
        };

        if (mode === 'sort') {
            addBtn('pl-sort-title-asc', 'fas fa-arrow-down-a-z', 'Judul A → Z');
            addBtn('pl-sort-title-desc', 'fas fa-arrow-down-z-a', 'Judul Z → A');
            addBtn('pl-sort-artist-asc', 'fas fa-user', 'Artis A → Z');
            addBtn('pl-sort-reverse', 'fas fa-arrows-up-down', 'Balik Urutan');
        } else if (mode === 'page') {
            addBtn('pl-rename', 'fas fa-pen', 'Ganti Nama Playlist');
            if (playlist.songs.length > 1) {
                addDivider();
                addBtn('pl-sort-title-asc', 'fas fa-arrow-down-a-z', 'Urutkan: Judul A → Z');
                addBtn('pl-sort-title-desc', 'fas fa-arrow-down-z-a', 'Urutkan: Judul Z → A');
                addBtn('pl-sort-artist-asc', 'fas fa-user', 'Urutkan: Artis A → Z');
                addBtn('pl-sort-reverse', 'fas fa-arrows-up-down', 'Balik Urutan Lagu');
            }
            addDivider();
            addBtn('pl-delete', 'fas fa-trash', 'Hapus Playlist', true);
        } else {
            // mode === 'item' (dari Sidebar Desktop / Mobile Library)
            addBtn('pl-open', 'fas fa-folder-open', 'Buka Playlist');
            addBtn('pl-rename', 'fas fa-pen', 'Ganti Nama');
            if (userPlaylistsData.length > 1) {
                addDivider();
                if (idx > 0) addBtn('pl-move-up', 'fas fa-arrow-up', 'Geser ke Atas');
                if (idx < userPlaylistsData.length - 1) addBtn('pl-move-down', 'fas fa-arrow-down', 'Geser ke Bawah');
            }
            addDivider();
            addBtn('pl-delete', 'fas fa-trash', 'Hapus Playlist', true);
        }

        backdrop.classList.remove('hidden');
        menu.classList.remove('hidden');
        positionContextMenu(menu, triggerBtn);
    };

    const handleSongMenuAction = async (action) => {
        if (!activeMenuContext) return;
        const ctx = activeMenuContext;
        closeSongContextMenu();

        // Aksi Playlist (mode item / page / sort)
        if (ctx.type === 'playlist') {
            const { playlistName } = ctx;
            if (action === 'pl-open') openUserPlaylist(playlistName);
            else if (action === 'pl-rename') openRenamePlaylistModal(playlistName);
            else if (action === 'pl-move-up') movePlaylistInList(playlistName, -1);
            else if (action === 'pl-move-down') movePlaylistInList(playlistName, 1);
            else if (action === 'pl-sort-title-asc') sortPlaylistSongs(playlistName, 'title-asc');
            else if (action === 'pl-sort-title-desc') sortPlaylistSongs(playlistName, 'title-desc');
            else if (action === 'pl-sort-artist-asc') sortPlaylistSongs(playlistName, 'artist-asc');
            else if (action === 'pl-sort-reverse') sortPlaylistSongs(playlistName, 'reverse');
            else if (action === 'pl-delete') confirmDeletePlaylist(playlistName);
            return;
        }

        const { song, index, source } = ctx;

        if (action === 'play-now') {
            handleSongClick(index, source);
        } else if (action === 'play-next') {
            player.playNext(song);
            UI.showToast(`"${UI.decodeHtml(song.title)}" akan diputar berikutnya.`, 'info');
        } else if (action === 'add-playlist') {
            openPlaylistModalWithSong(song);
        } else if (action === 'open-yt' && song.videoId) {
            window.open(`https://www.youtube.com/watch?v=${encodeURIComponent(song.videoId)}`, '_blank', 'noopener');
        } else if (action === 'copy-link') {
            const urlToCopy = song.audioUrl
                ? song.audioUrl
                : song.videoId
                    ? `https://youtu.be/${song.videoId}`
                    : '';
            if (!urlToCopy) return;
            try {
                await navigator.clipboard.writeText(urlToCopy);
                UI.showToast('Link lagu berhasil disalin!', 'success');
            } catch {
                UI.showToast('Gagal menyalin link.', 'error');
            }
        } else if (action === 'move-song-top') {
            const playlistName = source.slice('user-playlist-'.length);
            moveSongInPlaylist(playlistName, index, 0);
        } else if (action === 'move-song-up') {
            const playlistName = source.slice('user-playlist-'.length);
            moveSongInPlaylist(playlistName, index, index - 1);
        } else if (action === 'move-song-down') {
            const playlistName = source.slice('user-playlist-'.length);
            moveSongInPlaylist(playlistName, index, index + 1);
        } else if (action === 'remove-playlist') {
            const playlistName = source.slice('user-playlist-'.length);
            showConfirmModal(
                'Hapus Lagu',
                `Hapus "${UI.decodeHtml(song.title)}" dari playlist "${playlistName}"?`,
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
        } else if (action === 'remove-history') {
            const key = getSongKey(song);
            playedHistory = playedHistory.filter(item => getSongKey(item) !== key);
            saveHistory();
            UI.renderHistoryPage(playedHistory);
            syncHighlightCurrentSong();
            UI.showToast('Lagu dihapus dari riwayat.', 'info');
        } else if (action === 'delete-cloud-yt' && song.videoId) {
            showConfirmModal(
                'Hapus dari Koleksi YouTube',
                `Hapus "${UI.decodeHtml(song.title)}" secara permanen dari database Brich Cloud?`,
                async (pin) => {
                    try {
                        await API.deleteYouTubeTrack(song.videoId, pin);
                        sessionStorage.setItem('musiklo_admin_pin', pin);
                        koleksiData = koleksiData.filter(s => s.videoId !== song.videoId);
                        dataVersion++;
                        goHome();
                        UI.showToast('Lagu dihapus dari Koleksi YouTube Brich Cloud.', 'info');
                    } catch (err) {
                        if (String(err.message || '').toLowerCase().includes('pin')) {
                            sessionStorage.removeItem('musiklo_admin_pin');
                        }
                        UI.showToast(err.message || 'Gagal menghapus lagu.', 'error');
                    }
                },
                { requirePin: true, confirmText: 'Hapus Permanen' }
            );
        }
    };

    document.getElementById('song-menu-backdrop')?.addEventListener('click', closeSongContextMenu);
    window.addEventListener('resize', closeSongContextMenu);

    // === 7. GLOBAL DELEGATION (Menangani klik di elemen dinamis) ===
    document.body.addEventListener('click', (e) => {
        // 0. Klik tombol Titik Tiga (⋮) pada kartu lagu
        const menuTriggerBtn = e.target.closest('.song-menu-btn');
        if (menuTriggerBtn) {
            e.preventDefault();
            e.stopPropagation();
            const index = parseInt(menuTriggerBtn.dataset.index, 10);
            const source = menuTriggerBtn.dataset.playlist;
            openSongContextMenu(menuTriggerBtn, index, source);
            return;
        }

        // 0B. Klik salah satu item di Context Menu Lagu / Playlist
        const menuItemBtn = e.target.closest('.song-menu-item');
        if (menuItemBtn && menuItemBtn.dataset.menuAction) {
            e.preventDefault();
            e.stopPropagation();
            handleSongMenuAction(menuItemBtn.dataset.menuAction);
            return;
        }

        // 0C. Klik tombol Edit Nama Playlist (Desktop Header)
        const renamePlBtn = e.target.closest('.rename-playlist-trigger');
        if (renamePlBtn) {
            e.preventDefault();
            openRenamePlaylistModal(renamePlBtn.dataset.playlistName);
            return;
        }

        // 0D. Klik tombol Urutkan Playlist (Desktop Header)
        const sortPlBtn = e.target.closest('.sort-playlist-trigger');
        if (sortPlBtn) {
            e.preventDefault();
            openPlaylistContextMenu(sortPlBtn, sortPlBtn.dataset.playlistName, 'sort');
            return;
        }

        // 0E. Klik tombol ⋮ di Header Halaman Playlist (Mobile) atau di Daftar Playlist (Sidebar / Mobile Library)
        const plPageMenuBtn = e.target.closest('.playlist-page-menu-btn');
        if (plPageMenuBtn) {
            e.preventDefault();
            e.stopPropagation();
            openPlaylistContextMenu(plPageMenuBtn, plPageMenuBtn.dataset.playlistName, 'page');
            return;
        }

        const plItemMenuBtn = e.target.closest('.playlist-item-menu-btn');
        if (plItemMenuBtn) {
            e.preventDefault();
            e.stopPropagation();
            openPlaylistContextMenu(plItemMenuBtn, plItemMenuBtn.dataset.playlistName, 'item');
            return;
        }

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
            if (currentName) confirmDeletePlaylist(currentName);
            return;
        }

        // 5. Tombol Back di Mobile Playlist
        if (e.target.closest('#back-to-library-btn')) {
            e.preventDefault();
            currentOpenPlaylistName = null;
            UI.renderLibraryPage(userPlaylistsData);
            return;
        }

        // 6. Tombol Back ke Home (Desktop & Mobile Album)
        if (e.target.closest('#back-to-home-desktop-btn') || e.target.closest('#back-to-home-mobile-btn')) {
            e.preventDefault();
            goHome();
            return;
        }

        // 6B. Toggle tampilan Album vs Semua Lagu di Koleksi Lokal (Brich Cloud)
        const brichViewBtn = e.target.closest('.brich-view-pill');
        if (brichViewBtn) {
            e.preventDefault();
            const nextView = brichViewBtn.dataset.brichView;
            if (nextView && nextView !== brichViewMode) {
                brichViewMode = nextView;
                UI.renderHomePage(topChartsData, koleksiData, brichCatalog, brichViewMode);
                syncHighlightCurrentSong();
            }
            return;
        }

        // 6C. Tombol Putar Semua di halaman Album Brich Cloud
        const playAlbumBtn = e.target.closest('.play-brich-album-btn');
        if (playAlbumBtn) {
            e.preventDefault();
            const albumId = playAlbumBtn.dataset.albumId;
            if (albumId) {
                handleSongClick(0, `brich-album:${albumId}`);
            }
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
        if (e.target.closest('#volume-toggle-btn') || e.target.closest('#volume-icon')) {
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
                section.querySelectorAll('.song-item-grid.hidden, .album-item-grid.hidden').forEach(el => el.classList.remove('hidden'));
                btnTarget.classList.add('hidden');
                section.querySelector('.hide-button')?.classList.remove('hidden');
            } else if (btnTarget.classList.contains('hide-button')) {
                const section = btnTarget.closest('section');
                section.querySelectorAll('.song-item-grid, .album-item-grid').forEach((el, idx) => {
                    if (idx >= UI.INITIAL_VISIBLE_SONGS) el.classList.add('hidden');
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

        // 11B. Klik Kartu Album Brich Cloud
        const albumItem = e.target.closest('.album-item-grid');
        if (albumItem) {
            const albumId = albumItem.dataset.albumId;
            if (albumId) openBrichAlbum(albumId);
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
            e.target.style.setProperty('--progress-pct', `${Number(e.target.value) || 0}%`);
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
            closeSongContextMenu();
            ['settings-modal', 'playlist-modal', 'add-yt-modal', 'rename-playlist-modal', 'lyrics-modal', 'confirm-modal'].forEach(id => {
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