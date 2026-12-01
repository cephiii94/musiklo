// js/theme.js

const WALLPAPER_PRESETS = [
    {
        id: 'soft-blue-mesh',
        name: 'Langit Biru',
        type: 'gradient',
        value: 'radial-gradient(at 15% 20%, #a5c9ff 0px, transparent 55%), radial-gradient(at 85% 15%, #72a5f5 0px, transparent 50%), radial-gradient(at 70% 85%, #5b8de6 0px, transparent 55%), radial-gradient(at 20% 85%, #8ec5fc 0px, transparent 50%), linear-gradient(135deg, #6e9fe8 0%, #5887da 100%)'
    },
    {
        id: 'classic-blue',
        name: 'Biru Lembut',
        type: 'gradient',
        value: 'linear-gradient(135deg, #7aa7eb 0%, #6495ed 50%, #5b89e0 100%)'
    },
    {
        id: 'aurora-mint',
        name: 'Aurora Mint',
        type: 'gradient',
        value: 'radial-gradient(at 20% 25%, #80ed99 0px, transparent 55%), radial-gradient(at 80% 20%, #48bfe3 0px, transparent 52%), radial-gradient(at 60% 85%, #5390d9 0px, transparent 55%), linear-gradient(135deg, #4ea8de 0%, #4895ef 100%)'
    },
    {
        id: 'sunset-peach',
        name: 'Senja Hangat',
        type: 'gradient',
        value: 'radial-gradient(at 20% 20%, #ffbe98 0px, transparent 55%), radial-gradient(at 80% 30%, #f08cae 0px, transparent 50%), radial-gradient(at 50% 85%, #8e94f2 0px, transparent 55%), linear-gradient(135deg, #f7a072 0%, #c084fc 100%)'
    },
    {
        id: 'lavender-dusk',
        name: 'Lavender',
        type: 'gradient',
        value: 'radial-gradient(at 18% 22%, #c4b5fd 0px, transparent 52%), radial-gradient(at 82% 28%, #93c5fd 0px, transparent 52%), radial-gradient(at 65% 88%, #818cf8 0px, transparent 55%), linear-gradient(135deg, #8b5cf6 0%, #6366f1 100%)'
    },
    {
        id: 'midnight-ocean',
        name: 'Laut Malam',
        type: 'gradient',
        value: 'radial-gradient(at 25% 20%, #1d4ed8 0px, transparent 55%), radial-gradient(at 80% 25%, #0e7490 0px, transparent 52%), radial-gradient(at 50% 85%, #312e81 0px, transparent 60%), linear-gradient(135deg, #0f172a 0%, #1e293b 100%)'
    },
    {
        id: 'emerald-mist',
        name: 'Hutan Kabut',
        type: 'gradient',
        value: 'radial-gradient(at 20% 25%, #34d399 0px, transparent 55%), radial-gradient(at 80% 75%, #0284c7 0px, transparent 55%), linear-gradient(135deg, #0f766e 0%, #1e3a5f 100%)'
    },
    {
        id: 'dynamic-art',
        name: 'Cover Lagu',
        type: 'dynamic',
        value: 'linear-gradient(135deg, #6e9fe8 0%, #8b5cf6 100%)'
    }
];

const STORAGE_KEYS = {
    theme: 'musiklo-theme',
    wallpaper: 'musiklo-wallpaper-config',
    glassOpacity: 'musiklo-glass-opacity'
};

export class ThemeManager {
    constructor(options = {}) {
        this.onNotify = typeof options.onNotify === 'function' ? options.onNotify : null;
        this.wallpaperBgEl = document.getElementById('wallpaper-bg');
        this.settingsModal = document.getElementById('settings-modal');
        this.presetsGrid = document.getElementById('wallpaper-presets-grid');
        this.urlInput = document.getElementById('custom-wallpaper-url');
        this.opacitySlider = document.getElementById('glass-opacity-slider');
        this.opacityValue = document.getElementById('glass-opacity-value');
        this.currentArtUrl = '';
        this.wallpaperConfig = { mode: 'preset', value: 'soft-blue-mesh' };

        this.init();
    }

    notify(msg, type = 'info') {
        if (this.onNotify) this.onNotify(msg, type);
    }

    applyTheme(theme) {
        const normalized = theme === 'dark-mode' ? 'dark-mode' : 'light-mode';
        document.body.classList.remove('light-mode', 'dark-mode');
        document.body.classList.add(normalized);
        localStorage.setItem(STORAGE_KEYS.theme, normalized);

        const themeMeta = document.querySelector('meta[name="theme-color"]');
        if (themeMeta) {
            themeMeta.setAttribute('content', normalized === 'dark-mode' ? '#161b2e' : '#6b9ce8');
        }

        document.querySelectorAll('[data-theme-choice]').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.themeChoice === normalized);
        });
    }

    toggleTheme() {
        const currentTheme = localStorage.getItem(STORAGE_KEYS.theme) || 'light-mode';
        this.applyTheme(currentTheme === 'light-mode' ? 'dark-mode' : 'light-mode');
    }

    applyGlassOpacity(percent) {
        const clamped = Math.min(92, Math.max(35, Number(percent) || 68));
        const alpha = (clamped / 100).toFixed(2);
        const subAlpha = Math.min(0.95, (clamped + 10) / 100).toFixed(2);
        document.documentElement.style.setProperty('--glass-alpha', alpha);
        document.documentElement.style.setProperty('--glass-sub-alpha', subAlpha);
        localStorage.setItem(STORAGE_KEYS.glassOpacity, String(clamped));

        if (this.opacitySlider) this.opacitySlider.value = String(clamped);
        if (this.opacityValue) this.opacityValue.textContent = `${clamped}%`;
    }

    applyWallpaper(config, persist = true) {
        if (!config || typeof config !== 'object') {
            config = { mode: 'preset', value: 'soft-blue-mesh' };
        }
        this.wallpaperConfig = config;
        if (persist) {
            try {
                localStorage.setItem(STORAGE_KEYS.wallpaper, JSON.stringify(config));
            } catch (err) {
                console.warn('Gagal menyimpan wallpaper ke localStorage:', err);
                this.notify('Gambar terlalu besar untuk disimpan permanen, aktif untuk sesi ini.', 'info');
            }
        }

        if (!this.wallpaperBgEl) return;

        this.wallpaperBgEl.classList.remove('is-image', 'is-dynamic-blur');

        if (config.mode === 'custom' && config.value) {
            this.wallpaperBgEl.style.backgroundImage = `url("${config.value.replace(/"/g, '%22')}")`;
            this.wallpaperBgEl.classList.add('is-image');
        } else if (config.mode === 'preset' && config.value === 'dynamic-art') {
            if (this.currentArtUrl) {
                this.wallpaperBgEl.style.backgroundImage = `url("${this.currentArtUrl.replace(/"/g, '%22')}")`;
                this.wallpaperBgEl.classList.add('is-image', 'is-dynamic-blur');
            } else {
                const fallback = WALLPAPER_PRESETS[0];
                this.wallpaperBgEl.style.backgroundImage = fallback.value;
            }
        } else {
            const preset = WALLPAPER_PRESETS.find(p => p.id === config.value) || WALLPAPER_PRESETS[0];
            this.wallpaperBgEl.style.backgroundImage = preset.value;
        }

        this.syncPresetSelection();
    }

    updateDynamicArtwork(artUrl) {
        this.currentArtUrl = artUrl || '';
        if (this.wallpaperConfig?.mode === 'preset' && this.wallpaperConfig?.value === 'dynamic-art') {
            this.applyWallpaper(this.wallpaperConfig, false);
        }
    }

    renderWallpaperPresets() {
        if (!this.presetsGrid) return;
        this.presetsGrid.innerHTML = '';

        WALLPAPER_PRESETS.forEach(preset => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'wallpaper-swatch';
            btn.dataset.presetId = preset.id;
            btn.title = preset.name;

            const preview = document.createElement('span');
            preview.className = 'wallpaper-swatch-preview';
            preview.style.background = preset.value;
            if (preset.type === 'dynamic') {
                preview.innerHTML = '<i class="fas fa-compact-disc"></i>';
            }

            const label = document.createElement('span');
            label.className = 'wallpaper-swatch-label';
            label.textContent = preset.name;

            btn.appendChild(preview);
            btn.appendChild(label);

            btn.addEventListener('click', () => {
                this.applyWallpaper({ mode: 'preset', value: preset.id });
                if (this.urlInput) this.urlInput.value = '';
                this.notify(`Wallpaper diubah ke "${preset.name}".`, 'success');
            });

            this.presetsGrid.appendChild(btn);
        });

        this.syncPresetSelection();
    }

    syncPresetSelection() {
        if (!this.presetsGrid) return;
        const activeId = this.wallpaperConfig?.mode === 'preset' ? this.wallpaperConfig.value : '';
        this.presetsGrid.querySelectorAll('.wallpaper-swatch').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.presetId === activeId);
        });
    }

    compressImageFile(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
            reader.onload = () => {
                const img = new Image();
                img.onerror = () => reject(new Error('Format gambar tidak didukung.'));
                img.onload = () => {
                    const maxDim = 1600;
                    let { width, height } = img;
                    if (width > maxDim || height > maxDim) {
                        const ratio = Math.min(maxDim / width, maxDim / height);
                        width = Math.round(width * ratio);
                        height = Math.round(height * ratio);
                    }
                    const canvas = document.createElement('canvas');
                    canvas.width = width;
                    canvas.height = height;
                    const ctx = canvas.getContext('2d');
                    ctx.drawImage(img, 0, 0, width, height);
                    resolve(canvas.toDataURL('image/jpeg', 0.82));
                };
                img.src = reader.result;
            };
            reader.readAsDataURL(file);
        });
    }

    openSettings() {
        if (!this.settingsModal) return;
        this.settingsModal.classList.remove('hidden');
        this.syncPresetSelection();
    }

    closeSettings() {
        if (!this.settingsModal) return;
        this.settingsModal.classList.add('hidden');
    }

    setupSettingsListeners() {
        document.querySelectorAll('.settings-trigger').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                this.openSettings();
            });
        });

        document.getElementById('close-settings-modal')?.addEventListener('click', () => this.closeSettings());

        this.settingsModal?.addEventListener('click', (e) => {
            if (e.target === this.settingsModal) this.closeSettings();
        });

        document.querySelectorAll('[data-theme-choice]').forEach(btn => {
            btn.addEventListener('click', () => {
                this.applyTheme(btn.dataset.themeChoice);
            });
        });

        document.getElementById('apply-wallpaper-url-btn')?.addEventListener('click', () => {
            const url = (this.urlInput?.value || '').trim();
            if (!url || !/^https?:\/\//i.test(url)) {
                this.notify('Masukkan URL gambar yang valid (https://...).', 'error');
                return;
            }
            this.applyWallpaper({ mode: 'custom', value: url });
            this.notify('Wallpaper kustom diterapkan!', 'success');
        });

        const uploadInput = document.getElementById('upload-wallpaper-input');
        document.getElementById('upload-wallpaper-btn')?.addEventListener('click', () => {
            uploadInput?.click();
        });

        uploadInput?.addEventListener('change', async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            try {
                const dataUrl = await this.compressImageFile(file);
                this.applyWallpaper({ mode: 'custom', value: dataUrl });
                if (this.urlInput) this.urlInput.value = '';
                this.notify('Wallpaper dari perangkat diterapkan!', 'success');
            } catch (err) {
                this.notify(err.message || 'Gagal memuat gambar.', 'error');
            } finally {
                uploadInput.value = '';
            }
        });

        document.getElementById('reset-wallpaper-btn')?.addEventListener('click', () => {
            this.applyWallpaper({ mode: 'preset', value: 'soft-blue-mesh' });
            this.applyGlassOpacity(68);
            if (this.urlInput) this.urlInput.value = '';
            this.notify('Wallpaper dikembalikan ke default.', 'info');
        });

        this.opacitySlider?.addEventListener('input', (e) => {
            this.applyGlassOpacity(e.target.value);
        });
    }

    init() {
        this.renderWallpaperPresets();
        this.setupSettingsListeners();

        // Load saved theme (default light-mode sesuai sketsa putih glassmorphism di atas biru)
        const savedTheme = localStorage.getItem(STORAGE_KEYS.theme);
        this.applyTheme(savedTheme || 'light-mode');

        // Load saved glass opacity
        const savedOpacity = localStorage.getItem(STORAGE_KEYS.glassOpacity);
        this.applyGlassOpacity(savedOpacity || 68);

        // Load saved wallpaper
        let savedWallpaper = null;
        try {
            const raw = localStorage.getItem(STORAGE_KEYS.wallpaper);
            if (raw) savedWallpaper = JSON.parse(raw);
        } catch (_) {
            savedWallpaper = null;
        }
        this.applyWallpaper(savedWallpaper || { mode: 'preset', value: 'soft-blue-mesh' }, false);

        if (savedWallpaper?.mode === 'custom' && typeof savedWallpaper.value === 'string' && savedWallpaper.value.startsWith('http') && this.urlInput) {
            this.urlInput.value = savedWallpaper.value;
        }
    }
}
