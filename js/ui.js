// js/ui.js

// 1. KITA IMPORT DULU DARI UTILS
import { decodeHtml, escapeHtml, cleanSongTitle, formatTime, formatRelativeTime, getSongKey } from "./utils.js";
import { fetchLyrics } from "./api.js";

// 2. [PENTING] KITA EXPORT LAGI SUPAYA BISA DIPAKAI DI APP.JS
export { decodeHtml, escapeHtml, formatTime, getSongKey };

// Data kurasi mood & genre untuk halaman Discover
const DISCOVER_MOODS = [
    { label: 'Pop Indonesia', query: 'Pop Indonesia hits terbaru', icon: 'fa-music', bg: 'linear-gradient(135deg, #6495ed, #3a506b)' },
    { label: 'Lagu Galau', query: 'Lagu galau Indonesia terpopuler', icon: 'fa-cloud-rain', bg: 'linear-gradient(135deg, #5c6bc0, #283593)' },
    { label: 'Acoustic Chill', query: 'Acoustic chill cover Indonesia', icon: 'fa-guitar', bg: 'linear-gradient(135deg, #26a69a, #00695c)' },
    { label: 'Lo-Fi Fokus', query: 'lofi hip hop beats study chill', icon: 'fa-headphones', bg: 'linear-gradient(135deg, #ab47bc, #4a148c)' },
    { label: 'Jazz Santai', query: 'relaxing coffee shop jazz piano', icon: 'fa-mug-hot', bg: 'linear-gradient(135deg, #ff7043, #bf360c)' },
    { label: 'Indie Hits', query: 'Indie pop Indonesia terbaik', icon: 'fa-compact-disc', bg: 'linear-gradient(135deg, #ec407a, #880e4f)' },
    { label: 'Semangat Kerja', query: 'upbeat pop workout energy hits', icon: 'fa-bolt', bg: 'linear-gradient(135deg, #ffa726, #e65100)' },
    { label: 'Nostalgia 2000an', query: 'lagu nostalgia band Indonesia 2000an', icon: 'fa-radio', bg: 'linear-gradient(135deg, #42a5f5, #1565c0)' }
];

// Helper aman: decode entity dari YouTube API lalu escape untuk HTML/atribut
const safeText = (value) => escapeHtml(decodeHtml(value));

// Cache elemen DOM agar tidak dicari berulang-ulang
export const DOM = {
  mainContent: document.querySelector(".main-content"),
  mainContentMobile: document.querySelector(".main-content-mobile"),
  progressBarDesktop: document.getElementById("progress-bar"),
  currentTimeDesktop: document.getElementById("current-time-display"),
  totalTimeDesktop: document.getElementById("total-time-display"),
  lyricsText: document.getElementById("lyrics-text"),
  lyricsSection: document.querySelector(".lyrics-section"),
  lyricsHeader: document.getElementById("lyrics-header"),
};

// Jumlah lagu awal yang ditampilkan per koleksi (2 baris penuh di desktop)
export const INITIAL_VISIBLE_SONGS = 10;

// Fungsi Render Grid Lagu
const createSongGridHTML = (playlist, playlistName, limit = -1, showDelete = false) => {
    if (!Array.isArray(playlist) || playlist.length === 0) return '';

    let gridHTML = '';
    const itemsToRender = limit === -1 ? playlist : playlist.slice(0, limit);
    const safePlaylistName = escapeHtml(playlistName);

    itemsToRender.forEach((song, index) => {
        const isInitiallyHidden = (playlistName === 'topcharts' || playlistName === 'brich' || playlistName === 'koleksi') && index >= INITIAL_VISIBLE_SONGS;
        const hiddenClass = isInitiallyHidden ? 'hidden' : '';
        const title = safeText(song.title);
        const rawArtist = decodeHtml(song.artist);
        const rawAlbum = decodeHtml(song.albumName || '');
        const showAlbumInSub = !playlistName.startsWith('brich-album:') && rawAlbum && rawAlbum.toLowerCase() !== rawArtist.toLowerCase();
        const artist = escapeHtml(showAlbumInSub ? `${rawArtist} • ${rawAlbum}` : rawArtist);
        const songKey = escapeHtml(getSongKey(song));
        const fallbackThumb = song.videoId
            ? `https://img.youtube.com/vi/${escapeHtml(song.videoId)}/hqdefault.jpg`
            : './icons/icon.svg';
        const thumb = escapeHtml(song.thumbnailUrl || fallbackThumb);

        const menuBtnHTML = `<button type="button" class="song-menu-btn" data-index="${index}" data-playlist="${safePlaylistName}" title="Opsi lagu" aria-label="Opsi lagu"><i class="fas fa-ellipsis-vertical"></i></button>`;

        gridHTML += `
            <div class="song-item-grid ${hiddenClass}" 
                 data-index="${index}" 
                 data-playlist="${safePlaylistName}" 
                 data-song-key="${songKey}"
                 style="position:relative;">
                ${menuBtnHTML}
                <div class="song-thumb-wrap">
                    <img src="${thumb}" alt="${title}" loading="lazy">
                </div>
                <p class="title" title="${title}">${title}</p>
                <p class="artist" title="${artist}">${artist}</p>
            </div>`;
    });
    return gridHTML;
};

// Fungsi Render Grid Album / Folder Brich Cloud
const createAlbumGridHTML = (albums) => {
    if (!Array.isArray(albums) || albums.length === 0) return '';

    return albums.map((album, index) => {
        const isInitiallyHidden = index >= INITIAL_VISIBLE_SONGS;
        const hiddenClass = isInitiallyHidden ? 'hidden' : '';
        const albumId = escapeHtml(album.id || '');
        const title = safeText(album.name || 'Album');
        const subtitle = safeText(album.band || 'Brich Cloud');
        const hasCustomCover = album.coverUrl && album.coverUrl !== './icons/icon.svg';
        const coverHTML = hasCustomCover
            ? `<img src="${escapeHtml(album.coverUrl)}" alt="${title}" loading="lazy">`
            : `<div class="album-placeholder-art"><i class="fas ${album.isRoot ? 'fa-folder-open' : 'fa-compact-disc'}"></i></div>`;

        return `
            <div class="album-item-grid ${hiddenClass}"
                 data-album-id="${albumId}"
                 role="button"
                 tabindex="0"
                 title="Buka ${title}">
                <div class="song-thumb-wrap album-thumb-wrap">
                    ${coverHTML}
                    <span class="album-count-badge">${album.trackCount || 0} lagu</span>
                </div>
                <p class="title" title="${title}">${title}</p>
                <p class="artist" title="${subtitle}">${subtitle}</p>
            </div>`;
    }).join('');
};

// Render Halaman Utama (Hybrid: 1. Koleksi Lokal = Brich Cloud, 2. YouTube)
export const renderHomePage = (
  topCharts = [],
  koleksi = [],
  brichCatalog = { configured: false, tracks: [], albums: [], hasSubfolders: false, folderName: 'Brich Cloud' },
  brichViewMode = 'albums'
) => {
  const mobileContainer = DOM.mainContentMobile;
  const brichTracks = Array.isArray(brichCatalog?.tracks) ? brichCatalog.tracks : [];
  const brichAlbums = Array.isArray(brichCatalog?.albums) ? brichCatalog.albums : [];
  const hasAlbums = Boolean(brichCatalog?.hasSubfolders && brichAlbums.length > 0);
  const activeBrichView = hasAlbums && brichViewMode === 'albums' ? 'albums' : 'tracks';
  const brichFolder = escapeHtml(brichCatalog?.folderName || 'Brich Cloud');

  const brichHeadingHTML = `<i class="fas fa-cloud" style="color:var(--accent-primary); margin-right:0.45rem;"></i>Koleksi Lokal <span class="source-badge source-badge-cloud">Brich Cloud</span>`;
  const ytChartsHeadingHTML = `<i class="fab fa-youtube" style="color:#ff0000; margin-right:0.45rem;"></i>Top Charts <span class="source-badge source-badge-yt">YouTube</span>`;
  const ytKoleksiHeadingHTML = `<i class="fab fa-youtube" style="color:#ff0000; margin-right:0.45rem;"></i>Koleksi YouTube <span class="source-badge source-badge-yt">YouTube</span>`;

  const brichEmptyHTML = `
        <div class="section-empty-box">
            <i class="fas fa-cloud-arrow-up"></i>
            <p>Folder <strong>${brichFolder}</strong> di Brich Cloud terhubung, tetapi belum ada file audio (<code>.mp3</code>/<code>.m4a</code>/<code>.mp4</code>).</p>
        </div>`;

  const brichToggleHTML = hasAlbums ? `
        <div class="brich-view-toggle" role="tablist" aria-label="Tampilan Koleksi Lokal">
            <button type="button" class="brich-view-pill ${activeBrichView === 'albums' ? 'active' : ''}" data-brich-view="albums">
                <i class="fas fa-compact-disc"></i> Album (${brichAlbums.length})
            </button>
            <button type="button" class="brich-view-pill ${activeBrichView === 'tracks' ? 'active' : ''}" data-brich-view="tracks">
                <i class="fas fa-music"></i> Semua (${brichTracks.length})
            </button>
        </div>` : '';

  const buildDesktopSection = (id, titleHTML, tracks, source, hasShowAll = false, emptyFallbackHTML = '', extraActionHTML = '', customGridHTML = '', customItemCount = null) => {
    const itemCount = customItemCount !== null ? customItemCount : tracks.length;
    if (!itemCount && !emptyFallbackHTML && !extraActionHTML) return '';
    const bodyHTML = customGridHTML
      ? customGridHTML
      : (tracks.length ? `<div class="song-grid">${createSongGridHTML(tracks, source)}</div>` : emptyFallbackHTML);
    return `
            <section id="${id}" class="playlist-section-desktop glass-subcard">
                <div class="playlist-header">
                    <h2>${titleHTML}</h2>
                    <div class="show-all-container" style="display:flex; align-items:center; gap:0.5rem; flex-wrap:wrap;">
                        ${extraActionHTML}
                        ${hasShowAll && itemCount > INITIAL_VISIBLE_SONGS ? '<button class="show-all-button">Lihat Semua</button><button class="hide-button hidden">Sembunyikan</button>' : ''}
                    </div>
                </div>
                ${bodyHTML}
            </section>`;
  };

  const buildMobileSection = (titleHTML, tracks, source, hasShowAll = false, emptyFallbackHTML = '', extraActionHTML = '', customGridHTML = '', customItemCount = null) => {
    const itemCount = customItemCount !== null ? customItemCount : tracks.length;
    if (!itemCount && !emptyFallbackHTML && !extraActionHTML) return '';
    const bodyHTML = customGridHTML
      ? customGridHTML
      : (tracks.length ? `<div class="song-grid">${createSongGridHTML(tracks, source)}</div>` : emptyFallbackHTML);
    return `
        <section class="playlist-section-mobile glass-subcard">
            <div class="playlist-header-mobile">
                <h2>${titleHTML}</h2>
                <div class="show-all-container" style="display:flex; align-items:center; gap:0.4rem; flex-wrap:wrap;">
                    ${extraActionHTML}
                    ${hasShowAll && itemCount > INITIAL_VISIBLE_SONGS ? '<button class="show-all-button">Lihat Semua</button><button class="hide-button hidden">Sembunyikan</button>' : ''}
                </div>
            </div>
            ${bodyHTML}
        </section>`;
  };

  const emptyGuideHTML = `
        <div style="text-align:center; padding:3rem 1.5rem; color:var(--text-secondary);">
            <i class="fas fa-cloud-arrow-up" style="font-size:2.5rem; color:var(--accent-primary); margin-bottom:1rem;"></i>
            <h3 style="color:var(--text-primary); margin-bottom:0.5rem;">Belum Ada Lagu Dimuat</h3>
            <p style="max-width:420px; margin:0 auto 1.25rem; font-size:0.9rem;">
                Hubungkan folder <strong>Brich Cloud</strong> di <code>.env</code> atau klik <strong>Tambah Lagu</strong> untuk menambahkan lagu YouTube.
            </p>
        </div>`;

  const showBrichEmpty = brichCatalog?.configured ? brichEmptyHTML : '';
  const brichCustomGrid = activeBrichView === 'albums'
    ? `<div class="song-grid album-grid">${createAlbumGridHTML(brichAlbums)}</div>`
    : '';
  const brichItemCount = activeBrichView === 'albums' ? brichAlbums.length : brichTracks.length;
  const addYtBtnHTML = '<button type="button" class="add-track-header-btn add-yt-track-btn"><i class="fas fa-plus"></i> Tambah Lagu</button>';
  const ytEmptyHTML = '<div class="section-empty-box"><i class="fab fa-youtube" style="color:#ff4444;"></i><p>Belum ada lagu YouTube. Klik <strong>Tambah Lagu</strong> untuk menyimpan link YouTube ke Brich Cloud.</p></div>';

  const desktopSections =
    buildDesktopSection('brich-cloud-section', brichHeadingHTML, brichTracks, 'brich', true, showBrichEmpty, brichToggleHTML, brichCustomGrid, brichItemCount) +
    buildDesktopSection('koleksi-section', ytKoleksiHeadingHTML, koleksi, 'koleksi', true, ytEmptyHTML, addYtBtnHTML) +
    buildDesktopSection('top-charts-section', ytChartsHeadingHTML, topCharts, 'topcharts', true);

  const mobileSections =
    buildMobileSection(brichHeadingHTML, brichTracks, 'brich', true, showBrichEmpty, brichToggleHTML, brichCustomGrid, brichItemCount) +
    buildMobileSection(ytKoleksiHeadingHTML, koleksi, 'koleksi', true, ytEmptyHTML, addYtBtnHTML) +
    buildMobileSection(ytChartsHeadingHTML, topCharts, 'topcharts', true);

  DOM.mainContent.innerHTML = `<div id="main-content-scroll-area">${desktopSections || emptyGuideHTML}</div>`;
  mobileContainer.innerHTML = mobileSections || emptyGuideHTML;
};

// Render Halaman Detail Album / Folder Brich Cloud
export const renderBrichAlbumPage = (album, songs = []) => {
    const mobileContainer = DOM.mainContentMobile;
    const safeAlbumId = escapeHtml(album?.id || '');
    const safeTitle = safeText(album?.name || 'Album');
    const safeBand = safeText(album?.band || 'Brich Cloud');
    const safePath = Array.isArray(album?.path) && album.path.length > 0
        ? escapeHtml(album.path.join(' / '))
        : '';
    const hasCustomCover = album?.coverUrl && album.coverUrl !== './icons/icon.svg';
    const coverHTML = hasCustomCover
        ? `<img src="${escapeHtml(album.coverUrl)}" alt="${safeTitle}" class="album-hero-cover">`
        : `<div class="album-hero-cover album-placeholder-art"><i class="fas ${album?.isRoot ? 'fa-folder-open' : 'fa-compact-disc'}"></i></div>`;

    const gridHTML = createSongGridHTML(songs, `brich-album:${album?.id || ''}`, -1, false);
    const playAllBtnHTML = songs.length > 0
        ? `<button type="button" class="playlist-action-pill play-brich-album-btn" data-album-id="${safeAlbumId}"><i class="fas fa-play"></i> Putar Semua</button>`
        : '';

    const heroHTML = `
        <div class="album-hero-banner">
            ${coverHTML}
            <div class="album-hero-meta">
                <span class="source-badge source-badge-cloud">${album?.isRoot ? 'Folder Induk' : 'Album Brich Cloud'}</span>
                <h2 class="album-hero-title">${safeTitle}</h2>
                <p class="album-hero-sub">${safeBand} &bull; ${songs.length} Lagu${safePath ? ` &bull; ${safePath}` : ''}</p>
                <div class="album-hero-actions">${playAllBtnHTML}</div>
            </div>
        </div>`;

    DOM.mainContent.innerHTML = `
        <div id="main-content-scroll-area">
            <section class="playlist-section-desktop glass-subcard">
                <div class="playlist-header" style="display:flex; align-items:center; gap:0.85rem; margin-bottom:1rem;">
                    <button id="back-to-home-desktop-btn" class="back-button-desktop" style="background:none; border:none; color:var(--text-primary); font-size:1.25rem; cursor:pointer;" title="Kembali ke Home">
                        <i class="fas fa-arrow-left"></i>
                    </button>
                    <span style="color:var(--text-secondary); font-size:0.88rem; font-weight:500;">Kembali ke Koleksi Lokal</span>
                </div>
                ${heroHTML}
                ${songs.length === 0 ? '<p style="color:var(--text-secondary)">Belum ada lagu di album ini.</p>' : `<div class="song-grid">${gridHTML}</div>`}
            </section>
        </div>`;

    mobileContainer.innerHTML = `
        <section class="playlist-section-mobile glass-subcard">
            <div class="playlist-header-mobile" style="display:flex; align-items:center; gap:0.6rem; justify-content:flex-start;">
                <button id="back-to-home-mobile-btn" style="background:none; border:none; color:var(--text-primary); font-size:1.2rem; cursor:pointer;" title="Kembali">
                    <i class="fas fa-arrow-left"></i>
                </button>
                <h2 style="margin:0; font-size:1.1rem; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${safeTitle}</h2>
            </div>
            ${heroHTML}
            ${songs.length === 0 ? '<p style="color:var(--text-secondary); padding:1rem;">Belum ada lagu di album ini.</p>' : `<div class="song-grid">${gridHTML}</div>`}
        </section>`;
};

// Render Halaman Library (Mobile)
export const renderLibraryPage = (playlists) => {
  const mobileContainer = DOM.mainContentMobile;

  let playlistsHTML = "";
  if (playlists.length === 0) {
    playlistsHTML =
      '<p style="color:var(--text-secondary); text-align:center; padding:2rem;">Belum ada playlist. Buat satu sekarang!</p>';
  } else {
    playlistsHTML = '<ul class="mobile-playlist-list">';
    playlists.forEach((p, idx) => {
      const safeName = escapeHtml(p.name);
      playlistsHTML += `
                <li>
                    <a href="#" class="user-playlist-link-mobile" data-name="${safeName}">
                        <div class="playlist-icon"><i class="fas fa-music"></i></div>
                        <div class="playlist-info">
                            <span class="playlist-name">${safeName}</span>
                            <span class="playlist-count">${p.songs.length} Lagu</span>
                        </div>
                    </a>
                    <button type="button" class="playlist-item-menu-btn" data-playlist-name="${safeName}" data-playlist-index="${idx}" title="Opsi Playlist" aria-label="Opsi Playlist">
                        <i class="fas fa-ellipsis-vertical"></i>
                    </button>
                </li>`;
    });
    playlistsHTML += "</ul>";
  }

  mobileContainer.innerHTML = `
        <section class="library-section-mobile">
            <div class="library-header-mobile">
                <h2>Library</h2>
                <button id="create-playlist-btn-mobile" class="create-btn-mobile">
                    <i class="fas fa-plus"></i> Buat Playlist
                </button>
            </div>
            <div class="library-actions-mobile">
                <button id="export-playlists-btn-mobile" class="library-action-btn">
                    <i class="fas fa-download"></i> Backup JSON
                </button>
                <button id="import-playlists-btn-mobile" class="library-action-btn">
                    <i class="fas fa-upload"></i> Restore JSON
                </button>
            </div>
            ${playlistsHTML}
        </section>
    `;
};

// Render Halaman Discover (Mood & Genre)
export const renderDiscoverPage = () => {
  const mobileContainer = DOM.mainContentMobile;
  const cardsHTML = DISCOVER_MOODS.map(m => `
        <button class="discover-card" data-query="${escapeHtml(m.query)}" style="background: ${m.bg};">
            <i class="fas ${m.icon}"></i>
            <span>${escapeHtml(m.label)}</span>
        </button>
    `).join('');

  DOM.mainContent.innerHTML = `
        <div id="main-content-scroll-area">
            <section class="playlist-section-desktop glass-subcard">
                <div class="playlist-header">
                    <h2>Discover Mood & Genre</h2>
                </div>
                <div class="discover-grid">${cardsHTML}</div>
                <p style="color:var(--text-secondary); font-size:0.85rem; margin-top:1rem;">
                    <i class="fas fa-keyboard"></i> Pintasan Keyboard: <strong>Space</strong> Play/Pause &bull; <strong>&larr;/&rarr;</strong> Geser 5 dtk &bull; <strong>&uarr;/&darr;</strong> Volume &bull; <strong>M</strong> Mute &bull; <strong>N/P</strong> Lagu Berikut/Sebelum &bull; <strong>/</strong> Cari
                </p>
            </section>
        </div>`;

  mobileContainer.innerHTML = `
        <section class="playlist-section-mobile glass-subcard">
            <div class="playlist-header-mobile">
                <h2>Discover</h2>
            </div>
            <div class="discover-grid">${cardsHTML}</div>
        </section>`;
};

// Render Halaman Riwayat Putar (Penuh)
export const renderHistoryPage = (history) => {
  const mobileContainer = DOM.mainContentMobile;
  const gridHTML = history.length > 0
    ? `<div class="song-grid">${createSongGridHTML(history, 'history')}</div>`
    : '<p style="color:var(--text-secondary); padding: 1rem 0;">Belum ada riwayat lagu yang diputar.</p>';

  const clearBtnHTML = history.length > 0
    ? `<button id="clear-history-btn" style="background:#ff4444; color:white; border:none; padding:0.45rem 0.9rem; border-radius:20px; cursor:pointer; font-size:0.85rem;"><i class="fas fa-trash"></i> Bersihkan</button>`
    : '';

  DOM.mainContent.innerHTML = `
        <div id="main-content-scroll-area">
            <section class="playlist-section-desktop glass-subcard">
                <div class="playlist-header">
                    <h2>Riwayat Putar</h2>
                    ${clearBtnHTML}
                </div>
                ${gridHTML}
            </section>
        </div>`;

  mobileContainer.innerHTML = `
        <section class="playlist-section-mobile glass-subcard">
            <div class="playlist-header-mobile">
                <h2>Riwayat Putar</h2>
                ${clearBtnHTML}
            </div>
            ${gridHTML}
        </section>`;
};

// Render Daftar Played di Sidebar Kanan
export const renderPlayedSidebar = (history) => {
  const listEl = document.getElementById('played-list');
  if (!listEl) return;

  if (!Array.isArray(history) || history.length === 0) {
    listEl.innerHTML = '<li class="played-empty">Belum ada lagu diputar</li>';
    return;
  }

  listEl.innerHTML = history.slice(0, 8).map((song, idx) => {
    const title = safeText(song.title);
    const artist = safeText(song.artist);
    const fallbackThumb = song.videoId
      ? `https://img.youtube.com/vi/${escapeHtml(song.videoId)}/hqdefault.jpg`
      : './icons/icon.svg';
    const thumb = escapeHtml(song.thumbnailUrl || fallbackThumb);
    const relTime = escapeHtml(formatRelativeTime(song.playedAt));
    return `
        <li class="played-item" data-history-index="${idx}" title="Putar ${title}">
            <img src="${thumb}" alt="${title}" loading="lazy">
            <div class="played-details">
                <p class="played-title">${title}</p>
                <p class="played-artist">${artist}</p>
            </div>
            <p class="played-time">${relTime}</p>
        </li>`;
  }).join('');
};

// Render Hasil Pencarian
export const renderSearchResults = (results, query) => {
  const mobileContainer = DOM.mainContentMobile;
  const safeQuery = escapeHtml(query);
  const gridHTML = results.length > 0
    ? `<div class="song-grid">${createSongGridHTML(results, "search")}</div>`
    : '<p style="color:var(--text-secondary); padding: 1rem 0;">Tidak ada hasil yang ditemukan.</p>';

  DOM.mainContent.innerHTML = `
        <div id="main-content-scroll-area">
            <section class="playlist-section-desktop glass-subcard">
                <div class="playlist-header"><h2>Hasil untuk "${safeQuery}"</h2></div>
                ${gridHTML}
            </section>
        </div>`;

  mobileContainer.innerHTML = `
        <section class="playlist-section-mobile glass-subcard">
            <h2>Hasil untuk "${safeQuery}"</h2>
            ${gridHTML}
        </section>`;
};

// Render Halaman Playlist User
export const renderPlaylistPage = (playlistName, songs) => {
    const mobileContainer = DOM.mainContentMobile;
    const safeName = escapeHtml(playlistName);
    const gridHTML = createSongGridHTML(songs, `user-playlist-${playlistName}`, -1, true);

    const desktopActionsHTML = `
        <div class="playlist-header-actions">
            <button type="button" class="playlist-action-pill rename-playlist-trigger" data-playlist-name="${safeName}" title="Ganti Nama Playlist">
                <i class="fas fa-pen"></i> Edit
            </button>
            ${songs.length > 1 ? `
            <button type="button" class="playlist-action-pill sort-playlist-trigger" data-playlist-name="${safeName}" title="Urutkan Lagu">
                <i class="fas fa-arrow-up-wide-short"></i> Urutkan
            </button>` : ''}
            <button type="button" id="delete-playlist-btn" class="playlist-action-pill danger" data-playlist-name="${safeName}" title="Hapus Playlist Ini">
                <i class="fas fa-trash"></i> Hapus
            </button>
        </div>
    `;

    // Desktop
    DOM.mainContent.innerHTML = `
        <div id="main-content-scroll-area">
            <section class="playlist-section-desktop glass-subcard">
                <div class="playlist-header" style="display: flex; align-items: center; gap: 1rem; flex-wrap: wrap;">
                    <button id="back-to-home-desktop-btn" class="back-button-desktop" style="background:none; border:none; color:var(--text-primary); font-size:1.35rem; cursor:pointer;" title="Kembali ke Home">
                        <i class="fas fa-arrow-left"></i>
                    </button>
                    <h2 style="margin:0;">Playlist: ${safeName}</h2>
                    ${desktopActionsHTML}
                </div>
                ${songs.length === 0 ? '<p style="color:var(--text-secondary)">Belum ada lagu di playlist ini.</p>' : `<div class="song-grid">${gridHTML}</div>`}
            </section>
        </div>`;

    // Mobile
    mobileContainer.innerHTML = `
        <section class="playlist-section-mobile glass-subcard">
            <div class="playlist-header-mobile" style="display: flex; align-items: center; gap: 0.5rem; justify-content: space-between;">
                <div style="display:flex; align-items:center; gap:0.5rem; min-width:0;">
                    <button id="back-to-library-btn" style="background:none; border:none; color:var(--text-primary); font-size:1.2rem; cursor:pointer;">
                        <i class="fas fa-arrow-left"></i>
                    </button>
                    <h2 style="margin:0; font-size:1.2rem; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; max-width:210px;">${safeName}</h2>
                </div>
                <button type="button" class="playlist-item-menu-btn playlist-page-menu-btn" data-playlist-name="${safeName}" title="Opsi Playlist" aria-label="Opsi Playlist">
                    <i class="fas fa-ellipsis-vertical"></i>
                </button>
            </div>
             ${songs.length === 0 ? '<p style="color:var(--text-secondary); padding: 1rem;">Belum ada lagu di playlist ini.</p>' : `<div class="song-grid">${gridHTML}</div>`}
        </section>`;
};

// Update Tampilan Lirik Desktop & Mobile (aman dari race condition saat cepat ganti lagu)
let latestLyricsRequestId = 0;
export const updateLyricsDisplay = async (artist, title) => {
  const requestId = ++latestLyricsRequestId;
  const decodedTitle = decodeHtml(title);
  const decodedArtist = decodeHtml(artist);
  const cleanedTitle = cleanSongTitle(decodedTitle);
  const loadingMsg = `Mencari lirik untuk "${cleanedTitle}"...`;

  const mobileLyricsText = document.getElementById('lyrics-text-mobile');
  const mobileLyricsTitle = document.getElementById('lyrics-modal-title');
  const mobileLyricsArtist = document.getElementById('lyrics-modal-artist');

  if (DOM.lyricsText) DOM.lyricsText.textContent = loadingMsg;
  if (mobileLyricsText) mobileLyricsText.textContent = loadingMsg;
  if (mobileLyricsTitle) mobileLyricsTitle.textContent = decodedTitle || 'Lirik';
  if (mobileLyricsArtist) mobileLyricsArtist.textContent = decodedArtist || '';

  const lyrics = await fetchLyrics(decodedArtist, cleanedTitle);
  if (requestId !== latestLyricsRequestId) return; // Abaikan response lagu lama

  const finalLyrics = lyrics || 'Lirik untuk lagu ini tidak tersedia.';
  if (DOM.lyricsText) DOM.lyricsText.textContent = finalLyrics;
  if (mobileLyricsText) mobileLyricsText.textContent = finalLyrics;
};

// Tampilkan Loading
export const showLoader = () => {
  const loaderHTML = '<div class="loader"></div>';
  DOM.mainContent.innerHTML = loaderHTML;
  DOM.mainContentMobile.innerHTML = loaderHTML;
};

// Toast Notification System (aman dari XSS via textContent)
export const showToast = (message, type = 'success') => {
    const container = document.getElementById('toast-container');
    if (!container) return;

    const toast = document.createElement('div');
    toast.className = `toast ${type}`;

    let iconClass = 'fa-info-circle';
    if (type === 'success') iconClass = 'fa-check-circle';
    if (type === 'error') iconClass = 'fa-exclamation-circle';

    const icon = document.createElement('i');
    icon.className = `fas ${iconClass}`;

    const textSpan = document.createElement('span');
    textSpan.style.fontSize = '0.9rem';
    textSpan.style.fontWeight = '500';
    textSpan.textContent = message;

    toast.appendChild(icon);
    toast.appendChild(textSpan);
    container.appendChild(toast);

    // Auto remove after 3 seconds
    setTimeout(() => {
        toast.style.animation = 'toastFadeOut 0.3s forwards';
        toast.addEventListener('animationend', () => {
            if (toast.parentElement) toast.remove();
        });
    }, 3000);
};
