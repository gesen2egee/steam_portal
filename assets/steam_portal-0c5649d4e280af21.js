(function () {
    "use strict";

    var PRICE_SNAPSHOT_URL = window.__STEAM_PORTAL_PRICE_URL__ || "https://raw.githubusercontent.com/gesen2egee/steam_portal/main/data/price.json";
    var PRICE_SNAPSHOT_MAX_AGE_MS = 12 * 60 * 60 * 1000;
    var PRICE_SNAPSHOT_REQUEST_TIMEOUT_MS = 30000;
    var PRICE_SLIDER_STEPS = [0, 50, 100, 200, 300, 500, 800, 1200, 2000, 3000, 5000, null];
    var PRICE_SLIDER_MAX_INDEX = PRICE_SLIDER_STEPS.length - 1;
    var DISCOUNT_SLIDER_MAX = 100;
    var RATING_STEPS = [0, 80, 85, 90, 95];
    var SALE_CHECKS_KEY = "steam_portal_live_prices_v1";
    var SALE_SYNC_STATE_KEY = "steam_portal_price_sync_v1";
    var STATE_EXPORT_FORMAT = "steam-portal-state";
    var STATE_EXPORT_VERSION = 7;
    var STATE_EXPORT_SOURCE = "steam";
    var SORT_VALUES = ["river", "river_reverse", "relevance", "updated", "release", "name", "price_asc", "price_desc", "review", "review_count"];
    var EXPLORE_SORT_VALUES = ["tag_weighted", "cluster", "random"];
    var READ_GAMES_KEY = "steam_portal_read_games_v1";
    var RIVER_READ_FILTER_KEY = "steam_portal_river_read_filter_v1";
    var RIVERS_COLLAPSED_KEY = "steam_portal_rivers_collapsed_v2";
    var NEXT_EXPLORE_PREFETCH_KEY = "steam_portal_next_explore_v1";
    var NEXT_EXPLORE_PREFETCH_SIZE = 100;
    var PORTAL_SETTINGS_KEY = "steam_portal_settings_v1";
    var EXPORT_LAST_AT_KEY = "steam_portal_export_last_at_v1";
    var EXPORT_DUE_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;
    var REMOTE_SYNC_CONFIG_KEY = "steam_portal_remote_sync_v1";
    var REMOTE_SYNC_FORMAT = "steam-portal-remote-sync";
    var REMOTE_SYNC_VERSION = 1;
    var REMOTE_SYNC_STATE_VERSION = 7;
    var REMOTE_SYNC_RENTRY_MAX_CHARS = 200000;
    var REMOTE_SYNC_CHUNK_CHARS = 145000;
    var REMOTE_SYNC_MAX_CHUNKS = 256;
    var REMOTE_SYNC_HISTORY_LIMIT = 50;
    var REMOTE_SYNC_MAX_ENCODED_CHARS = 20 * 1024 * 1024;
    var REMOTE_SYNC_REQUEST_TIMEOUT_MS = 30000;
    var REMOTE_SYNC_RENTRY_CREATE_DELAY_MS = 6500;
    var REMOTE_SYNC_RENTRY_HOSTS = new Set(["rentry.co", "rentry.org"]);
    var ADULT_TAGS = new Set(["裸露", "色情內容", "Hentai"].map(normalizeText));
    var LIST_COLORS = [
      { key: "orange", label: "橘色" },
      { key: "pink", label: "粉色" },
      { key: "green", label: "綠色" },
      { key: "blue", label: "藍色" },
      { key: "purple", label: "紫色" },
      { key: "cyan", label: "青色" },
      { key: "red", label: "紅色" },
      { key: "yellow", label: "黃色" },
      { key: "teal", label: "藍綠色" },
      { key: "indigo", label: "靛色" },
      { key: "lime", label: "萊姆色" },
      { key: "brown", label: "棕色" },
      { key: "gray", label: "灰色" },
      { key: "magenta", label: "洋紅色" },
      { key: "sky", label: "天藍色" },
      { key: "olive", label: "橄欖色" }
    ];
    var SYSTEM_LIST_DEFAULTS = {
      favorites: { title: "收藏", color: "orange", markRead: true, recommended: true },
      wishlist: { title: "願望", color: "pink", markRead: true, recommended: true },
      owned: { title: "已購買", color: "green", markRead: true, recommended: false }
    };
    var LIST_EDITOR_PAGE_SIZE = 120;
    var EXPLORE_COMMON_TAGS = new Set([
      "單人", "獨立", "冒險", "休閒", "動作", "模擬", "角色扮演", "多人", "策略", "免費遊玩", "合作",
      "玩家對戰", "線上合作", "裸露", "搶先體驗", "暴力", "運動", "競速", "教育學習", "工具", "遊戲開發", "音訊製作"
    ].map(normalizeText));

    var dataElement = document.getElementById("gameData");
    var payload = window.__STEAM_PORTAL_DATA__ || { items: [] };
    if (!window.__STEAM_PORTAL_DATA__) {
      try {
        payload = JSON.parse(dataElement ? dataElement.textContent : "{}");
      } catch (error) {
        payload = { items: [] };
      }
    }

    var embeddedItems = Array.isArray(payload.items) ? payload.items : [];
    var embeddedDetails = Object.create(null);
    embeddedItems.forEach(function (item) {
      embeddedDetails[String(item.appid || "")] = {
        core_points: Array.isArray(item.core_points) ? item.core_points : [],
        player_essay: String(item.player_essay || ""),
        improvement_essay: String(item.improvement_essay || ""),
        screenshots: Array.isArray(item.screenshots) ? item.screenshots : []
      };
    });
    var dataAdapter = window.__STEAM_PORTAL_DATA_ADAPTER__ || {
      loadCatalog: function () { return Promise.resolve(payload); },
      loadDetail: function (appid) {
        var detail = embeddedDetails[String(appid || "")];
        return detail ? Promise.resolve(detail) : Promise.reject(new Error("找不到遊戲詳情"));
      }
    };
    window.__STEAM_PORTAL_DATA_ADAPTER__ = dataAdapter;

    var games = embeddedItems.map(normalizeGame);
    var gameMap = Object.create(null);
    games.forEach(function (game) { gameMap[game.appid] = game; });
    var storageWorks = true;
    var storageReadyPromise = openPortalDatabase();
    var storageWriteQueue = Promise.resolve();
    var portalReady = false;
    var favorites = new Set();
    var readGames = new Set();
    var lastExportAt = 0;
    var remoteSyncConfig = { rentryUrl: "", editCode: "" };
    var remoteSyncManifest = null;
    var remoteSyncStatus = { message: "", isError: false };
    var remoteSyncBusy = false;
    var remoteSyncAutoLoadStarted = false;
    var portalSettings = defaultPortalSettings();
    var tagBlacklistKeys = new Set();
    var displayTraditionalNames = false;
    var pageSpoilersHidden = false;
    var mobilePreview = new URLSearchParams(window.location.search).get("mobile") === "1";
    var saleChecks = Object.create(null);
    var saleSync = { lastRunAt: 0, lastResult: null, lastError: "", busy: false, progress: null };
    var priceSnapshot = { status: "loading", generatedAt: 0, itemCount: 0, lastError: "" };
    var detailRequests = Object.create(null);
    var rivers = [];
    var exploreRiver = null;
    var pendingSearch = null;
    var nextExplorePrefetch = null;
    var nextExplorePrefetchTimer = 0;
    var fixedReadIdsCache = null;
    var settingsSelectedListId = "";
    var settingsListItemQuery = "";
    var settingsListVisibleCount = LIST_EDITOR_PAGE_SIZE;
    var settingsOwnedImportSteamId = "";
    var settingsPage = "display";
    var listImportPreview = null;
    var wishlistImportPreview = null;
    var ownedImportPreview = null;
    var portalImportPreview = null;
    var riversCollapsed = true;
    var riverReadMode = "all";
    var pendingRiverSourceIds = null;
    var lastResults = [];
    var readGamesVersion = 0;
    var settingsVisibilityVersion = 0;
    var priceSnapshotVersion = 0;
    var riverInitializationPending = false;
    var riverViewCache = { key: "", ids: null };
    var state = readUrlState();
    var loadBatchSize = 48;
    var riverVisibleCount = loadBatchSize;
    var riverLoadObserver = null;
    var mobileReadObserver = null;
    var mobileReadVisibleCards = new WeakMap();
    var mobileReadScrollSerial = 0;
    var mobileReadLastScrollY = null;
    var mobileReadLastScrollAt = 0;
    var mobileReadLayoutLockUntil = 0;
    var portalToastTimer = null;
    var topicCounts = Object.create(null);
    var expandedMobileGameIds = new Set();
    var mobileEssayTabs = Object.create(null);
    var detailEssayTab = "player";
    var mobileMedia = window.matchMedia("(max-width: 760px)");
    var lastMobileLayout = mobilePreview || mobileMedia.matches;

    var el = {
      browse: document.getElementById("browseView"),
      detail: document.getElementById("detailView"),
      searchForm: document.getElementById("searchForm"),
      searchInput: document.getElementById("searchInput"),
      resultCount: document.getElementById("resultCount"),
      gameList: document.getElementById("gameList"),
      pagination: document.getElementById("pagination"),
      mobileSort: document.getElementById("mobileSortSelect"),
      activeFilters: document.getElementById("activeFilters"),
      sort: document.getElementById("sortSelect"),
      priceChoices: document.getElementById("priceChoices"),
      settingsButton: document.getElementById("settingsButton"),
      demoFilter: document.getElementById("demoFilter"),
      rating: document.getElementById("ratingFilter"),
      ratingValue: document.getElementById("ratingValue"),
      minPriceSlider: document.getElementById("minPriceSlider"),
      maxPriceSlider: document.getElementById("maxPriceSlider"),
      priceRangeFill: document.getElementById("priceRangeFill"),
      priceRangeValue: document.getElementById("priceRangeValue"),
      minPrice: document.getElementById("minPriceInput"),
      maxPrice: document.getElementById("maxPriceInput"),
      saleOnlyFilter: document.getElementById("saleOnlyFilter"),
      minDiscountSlider: document.getElementById("minDiscountSlider"),
      maxDiscountSlider: document.getElementById("maxDiscountSlider"),
      discountRangeFill: document.getElementById("discountRangeFill"),
      minDiscount: document.getElementById("minDiscountInput"),
      maxDiscount: document.getElementById("maxDiscountInput"),
      saleDiscountValue: document.getElementById("saleDiscountValue"),
      minYear: document.getElementById("minYearInput"),
      maxYear: document.getElementById("maxYearInput"),
      language: document.getElementById("languageFilter"),
      topicModeChoices: document.getElementById("topicModeChoices"),
      topicSearch: document.getElementById("topicSearchInput"),
      topicOptions: document.getElementById("topicOptions"),
      screenshotHoverPreview: document.getElementById("screenshotHoverPreview"),
      screenshotHoverPreviewImage: document.getElementById("screenshotHoverPreviewImage"),
      riverCount: document.getElementById("riverCount"),
      riverShortcuts: document.getElementById("riverShortcuts"),
      riverList: document.getElementById("riverList"),
      riverPanel: document.querySelector(".river-panel"),
      riverToggle: document.getElementById("riverToggle"),
      riverReadFilter: document.getElementById("riverReadFilter"),
      storageNote: document.getElementById("storageNote"),
      manualSaleSyncButton: document.getElementById("manualSaleSyncButton"),
      saleSyncAge: document.getElementById("saleSyncAge"),
      exportVisibleListButton: document.getElementById("exportVisibleListButton"),
      exportStateButton: document.getElementById("exportStateButton"),
      importStateButton: document.getElementById("settingsImportStateButton"),
      importStateFile: document.getElementById("importStateFile"),
      backupStatus: document.getElementById("backupStatus"),
      settingsRemoteSyncUrl: document.getElementById("settingsRemoteSyncUrl"),
      settingsRemoteShareUrl: document.getElementById("settingsRemoteShareUrl"),
      settingsRemotePublish: document.getElementById("settingsRemotePublish"),
      settingsRemoteLoad: document.getElementById("settingsRemoteLoad"),
      settingsRemoteCopy: document.getElementById("settingsRemoteCopy"),
      settingsRemoteHistory: document.getElementById("settingsRemoteHistory"),
      settingsRemoteRollback: document.getElementById("settingsRemoteRollback"),
      settingsRemoteStatus: document.getElementById("settingsRemoteStatus"),
      filters: document.getElementById("filtersPanel"),
      backdrop: document.getElementById("filtersBackdrop"),
      mobileFilter: document.getElementById("mobileFilterButton"),
      mobileHub: document.getElementById("mobileHubButton"),
      mobileDrawerClose: document.getElementById("mobileDrawerCloseButton"),
      mobileSearchForm: document.getElementById("mobileSearchForm"),
      mobileSearchInput: document.getElementById("mobileSearchInput"),
      mobileRiverList: document.getElementById("mobileRiverList"),
      mobileSearchRiverList: document.getElementById("mobileSearchRiverList"),
      mobileSearchRiverToggle: document.getElementById("mobileSearchRiverToggle"),
      mobileRiverTitle: document.getElementById("mobileRiverTitle"),
      mobileRiverProgress: document.getElementById("mobileRiverProgress"),
      mobileSettings: document.getElementById("mobileSettingsButton"),
      settingsBackdrop: document.getElementById("settingsBackdrop"),
      settingsClose: document.getElementById("settingsCloseButton"),
      settingsHideSpoilers: document.getElementById("settingsHideSpoilers"),
      settingsAdultEnabled: document.getElementById("settingsAdultEnabled"),
      settingsCaptureExplore: document.getElementById("settingsCaptureExplore"),
      settingsClearExplore: document.getElementById("settingsClearExplore"),
      settingsExploreSummary: document.getElementById("settingsExploreSummary"),
      settingsBlacklistSelect: document.getElementById("settingsBlacklistSelect"),
      settingsBlacklistAdd: document.getElementById("settingsBlacklistAdd"),
      settingsBlacklistList: document.getElementById("settingsBlacklistList"),
      settingsClearRead: document.getElementById("settingsClearRead"),
      settingsClearReadConfirm: document.getElementById("settingsClearReadConfirm"),
      settingsClearReadCancel: document.getElementById("settingsClearReadCancel"),
      settingsClearReadApply: document.getElementById("settingsClearReadApply"),
      settingsListSelect: document.getElementById("settingsListSelect"),
      settingsListName: document.getElementById("settingsListName"),
      settingsListColor: document.getElementById("settingsListColor"),
      settingsListRead: document.getElementById("settingsListRead"),
      settingsListRecommended: document.getElementById("settingsListRecommended"),
      settingsCreateList: document.getElementById("settingsCreateList"),
      settingsSaveList: document.getElementById("settingsSaveList"),
      settingsDeleteList: document.getElementById("settingsDeleteList"),
      settingsListSummary: document.getElementById("settingsListSummary"),
      settingsListItemSearch: document.getElementById("settingsListItemSearch"),
      settingsListItems: document.getElementById("settingsListItems"),
      settingsListActionTarget: document.getElementById("settingsListActionTarget"),
      settingsImportList: document.getElementById("settingsImportList"),
      settingsListImportText: document.getElementById("settingsListImportText"),
      settingsListImportStatus: document.getElementById("settingsListImportStatus"),
      settingsListImportFile: document.getElementById("settingsListImportFile"),
      settingsListImportDrop: document.getElementById("settingsListImportDrop"),
      settingsListImportPreview: document.getElementById("settingsListImportPreview"),
      settingsApplyListImport: document.getElementById("settingsApplyListImport"),
      settingsOwnedMhtml: document.getElementById("settingsOwnedMhtml"),
      settingsOwnedMhtmlText: document.getElementById("settingsOwnedMhtmlText"),
      settingsOwnedMhtmlDrop: document.getElementById("settingsOwnedMhtmlDrop"),
      settingsPreviewOwnedMhtml: document.getElementById("settingsPreviewOwnedMhtml"),
      settingsApplyOwnedMhtml: document.getElementById("settingsApplyOwnedMhtml"),
      settingsOwnedImportPreview: document.getElementById("settingsOwnedImportPreview"),
      settingsSteamId64: document.getElementById("settingsSteamId64"),
      settingsBuildWishlistUrl: document.getElementById("settingsBuildWishlistUrl"),
      settingsWishlistApiLink: document.getElementById("settingsWishlistApiLink"),
      settingsWishlistJson: document.getElementById("settingsWishlistJson"),
      settingsWishlistFile: document.getElementById("settingsWishlistFile"),
      settingsWishlistDrop: document.getElementById("settingsWishlistDrop"),
      settingsImportWishlistJson: document.getElementById("settingsImportWishlistJson"),
      settingsApplyWishlistJson: document.getElementById("settingsApplyWishlistJson"),
      settingsWishlistImportPreview: document.getElementById("settingsWishlistImportPreview"),
      settingsStateImportText: document.getElementById("settingsStateImportText"),
      settingsStateImportDrop: document.getElementById("settingsStateImportDrop"),
      settingsApplyStateImport: document.getElementById("settingsApplyStateImport"),
      settingsStateImportPreview: document.getElementById("settingsStateImportPreview"),
      settingsManualSaleSyncButton: document.getElementById("settingsManualSaleSyncButton"),
      settingsSaleSyncSummary: document.getElementById("settingsSaleSyncSummary"),
      settingsTabs: document.getElementById("settingsTabs"),
      createListDialog: document.getElementById("createListDialog"),
      createListName: document.getElementById("createListName"),
      createListColor: document.getElementById("createListColor"),
      createListRead: document.getElementById("createListRead"),
      createListRecommended: document.getElementById("createListRecommended"),
      createListConfirm: document.getElementById("createListConfirm"),
      createListCancel: document.getElementById("createListCancel"),
      createListCancelButton: document.getElementById("createListCancelButton"),
      settingsManualImportStatus: document.getElementById("settingsManualImportStatus")
    };

    function initializePortalRivers(initialExploreGameId, renderAfter) {
      ensureSystemLists();
      var restoredPrefetch = restoreNextExplorePrefetch();
      prepareExploreRiver(initialExploreGameId, restoredPrefetch ? restoredPrefetch.ids : null);
      riverInitializationPending = false;
      var selectedRiver = restoreRiverStateFromUrl();
      favorites = new Set((listById("favorites") ? listById("favorites").ids : []).map(String));
      reconcileDynamicRivers();
      initializeRiverPosition();
      syncUrl(true);
      topicCounts = countTopicValues();
      if (renderAfter) render();
    }

    function isMobileLayout() {
      return mobilePreview || mobileMedia.matches;
    }

    function syncMobileLayoutClass() {
      lastMobileLayout = isMobileLayout();
      document.body.classList.toggle("mobile-layout", lastMobileLayout);
    }

    function finishPortalInitialization() {
      if (!state.riverId) state.riverId = "explore";
      if (state.detailId && (!gameMap[state.detailId] || !gameAllowedBySettings(gameMap[state.detailId]))) state.detailId = "";
      var initialExploreGameId = state.riverId === "explore" ? state.detailId : "";
      var deferRiverInitialization = !!state.detailId;
      riverInitializationPending = deferRiverInitialization;
      topicCounts = Object.create(null);
      portalReady = true;
      document.body.classList.toggle("mobile-preview", mobilePreview);
      syncMobileLayoutClass();
      if (deferRiverInitialization) {
        lastResults = [gameMap[state.detailId]];
        render();
        window.setTimeout(function () { initializePortalRivers(initialExploreGameId, true); }, 0);
      } else {
        initializePortalRivers(initialExploreGameId, false);
        render();
      }
      updateManualSaleSyncButton();
      updateSaleSyncAge();
      updateManualSaleSyncButton();
      updateExportButton();
      window.setInterval(function () {
        updateSaleSyncAge();
        updateManualSaleSyncButton();
        updateExportButton();
      }, 1000);
      maybeAutoLoadRemoteSync();
    }

    function initializePortalState() {
      var initialPriceResult = null;
      var initialPriceApplied = false;
      function applyInitialPriceResult(result) {
        if (initialPriceApplied) return;
        initialPriceApplied = true;
        applyPriceSnapshot(result);
        if (portalReady) {
          render();
          updateManualSaleSyncButton();
          updateSaleSyncAge();
          updateManualSaleSyncButton();
        }
      }
      loadPriceSnapshot().then(function (result) {
        initialPriceResult = result;
        if (portalReady) applyInitialPriceResult(result);
      });
      Promise.all([
        loadReadGames(),
        loadPortalSettings(),
        loadSaleChecks(),
        loadSaleSyncState(),
        loadRivers(),
        loadNextExplorePrefetch(),
        loadRiversCollapsed(),
        loadRiverReadMode(),
        loadLastExportAt(),
        loadRemoteSyncConfig()
      ]).then(function (values) {
        readGames = values[0];
        readGamesVersion += 1;
        portalSettings = values[1];
        refreshSettingsCaches();
        displayTraditionalNames = portalSettings.displayTraditionalNames;
        pageSpoilersHidden = portalSettings.hideNegative;
        saleChecks = values[2];
        saleSync = values[3];
        rivers = values[4];
        nextExplorePrefetch = values[5];
        riversCollapsed = values[6];
        riverReadMode = values[7];
        if (initialPriceResult) applyInitialPriceResult(initialPriceResult);
        lastExportAt = values[8];
        remoteSyncConfig = values[9];
        finishPortalInitialization();
      }).catch(function () {
        markStorageFailure();
        finishPortalInitialization();
      });
    }

    function normalizeGame(game) {
      var normalized = Object.assign({}, game);
      normalized.appid = String(game.appid || "");
      normalized.name = String(game.name || "");
      normalized.translated_name = String(game.translated_name || "");
      normalized.subtitle = String(game.subtitle || "");
      normalized.tags = Array.isArray(game.tags) ? game.tags.map(String) : [];
      normalized.genres = Array.isArray(game.genres) ? game.genres.map(String) : [];
      normalized.categories = Array.isArray(game.categories) ? game.categories.map(String) : [];
      normalized.developers = Array.isArray(game.developers) ? game.developers.map(String) : [];
      normalized.publishers = Array.isArray(game.publishers) ? game.publishers.map(String) : [];
      normalized.authors = Array.isArray(game.authors) ? game.authors.map(String) : normalized.developers.concat(normalized.publishers);
      normalized.clusterId = game.cluster_id === null || game.cluster_id === undefined ? "" : String(game.cluster_id).trim();
      normalized.topicGroups = buildTopicGroups(normalized);
      normalized.topics = normalized.topicGroups.reduce(function (all, group) { return all.concat(group.values); }, []);
      normalized.topicKeys = normalized.topicGroups.reduce(function (all, group) { return all.concat(group.keys); }, []);
      normalized.topicSet = new Set(normalized.topicKeys);
      normalized.tagKeys = normalized.tags.map(normalizeText);
      normalized.authorSet = new Set(normalized.authors);
      normalized.nameKey = normalizeText(normalized.name);
      normalized.translatedNameKey = normalizeText(normalized.translated_name);
      normalized.subtitleKey = normalizeText(normalized.subtitle);
      normalized.searchText = normalizeText([
        normalized.appid, normalized.name, normalized.translated_name,
        normalized.subtitle, normalized.topics.join(" "), normalized.authors.join(" ")
      ].join(" "));
      normalized.releaseYear = Number.isFinite(Number(game.release_year)) ? Number(game.release_year) : null;
      normalized.requiredAge = Number.isFinite(Number(game.required_age)) ? Math.max(0, Number(game.required_age)) : 0;
      normalized.isAdult = normalized.requiredAge > 0 || normalized.topicKeys.some(function (value) { return ADULT_TAGS.has(value); });
      normalized.allowedSettingsVersion = -1;
      normalized.allowedBySettings = false;
      normalized.hasDemo = game.has_demo === true;
      normalized.priceValue = game.price_value === null || game.price_value === undefined ? null : Number(game.price_value);
      normalized.review = game.review && typeof game.review === "object" ? game.review : {};
      normalized.reviewPercent = Number(normalized.review.percent_positive || 0);
      normalized.reviewCount = Number(normalized.review.total_reviews || 0);
      normalized.languages = Array.isArray(game.chinese_languages) ? game.chinese_languages : [];
      normalized.corePointLabels = Array.isArray(game.core_point_labels) ? game.core_point_labels.map(String).slice(0, 3) : [];
      normalized.core_points = Array.isArray(game.core_points) ? game.core_points.map(String) : [];
      normalized.player_essay = String(game.player_essay || "");
      normalized.improvement_essay = String(game.improvement_essay || "");
      normalized.screenshots = Array.isArray(game.screenshots) ? game.screenshots.map(String) : [];
      normalized.detailStatus = normalized.player_essay || normalized.improvement_essay || normalized.core_points.length || normalized.screenshots.length ? "ready" : "idle";
      normalized.detailError = "";
      var historicalLow = game.historical_low && typeof game.historical_low === "object" ? game.historical_low : null;
      var historicalLowValue = historicalLow && historicalLow.price_value !== null && historicalLow.price_value !== undefined ? Number(historicalLow.price_value) : null;
      normalized.historicalLow = historicalLow && Number.isFinite(historicalLowValue) ? {
        priceLabel: String(historicalLow.price_label || ""),
        priceValue: historicalLowValue
      } : null;
      normalized.updatedNs = Number(game.updated_ns || 0);
      return normalized;
    }

    function normalizeText(value) {
      return String(value || "").trim().toLowerCase();
    }

    function portalBuildId() {
      if (window.__STEAM_PORTAL_BUILD_ID__) return String(window.__STEAM_PORTAL_BUILD_ID__);
      var meta = document.querySelector('meta[name="steam-portal-build"]');
      return meta ? String(meta.getAttribute("content") || "") : "embedded";
    }

    function simpleHash(value) {
      var hash = 2166136261;
      var text = String(value || "");
      for (var index = 0; index < text.length; index++) {
        hash ^= text.charCodeAt(index);
        hash = Math.imul(hash, 16777619);
      }
      return (hash >>> 0).toString(16);
    }

    function normalizeTopicMode(value) {
      return String(value || "") === "all" ? "all" : "any";
    }

    function normalizeMinPrice(value) {
      var text = String(value === null || value === undefined ? "" : value).trim();
      if (!text) return "";
      var numeric = Number(text);
      if (!Number.isFinite(numeric) || numeric <= 0) return "";
      return String(Math.round(numeric));
    }

    function normalizeMaxPrice(value) {
      var text = String(value === null || value === undefined ? "" : value).trim();
      if (!text) return "";
      var numeric = Number(text);
      if (!Number.isFinite(numeric) || numeric < 0) return "";
      return String(Math.round(numeric));
    }

    function normalizePricePair(minValue, maxValue) {
      var min = normalizeMinPrice(minValue);
      var max = normalizeMaxPrice(maxValue);
      if (min !== "" && max !== "" && Number(min) > Number(max)) {
        var swappedMin = max === "0" ? "" : max;
        var swappedMax = min;
        min = swappedMin;
        max = swappedMax;
      }
      return { minPrice: min, maxPrice: max };
    }

    function normalizeMinDiscount(value) {
      var text = String(value === null || value === undefined ? "" : value).trim();
      if (!text) return "";
      var numeric = Number(text);
      if (!Number.isFinite(numeric) || numeric <= 0) return "";
      return String(Math.min(DISCOUNT_SLIDER_MAX, Math.round(numeric)));
    }

    function normalizeMaxDiscount(value) {
      var text = String(value === null || value === undefined ? "" : value).trim();
      if (!text) return "";
      var numeric = Number(text);
      if (!Number.isFinite(numeric) || numeric < 0 || numeric >= DISCOUNT_SLIDER_MAX) return "";
      return String(Math.round(numeric));
    }

    function normalizeDiscountPair(minValue, maxValue) {
      var min = normalizeMinDiscount(minValue);
      var max = normalizeMaxDiscount(maxValue);
      if (min !== "" && max !== "" && Number(min) > Number(max)) {
        var swappedMin = max === "0" ? "" : max;
        var swappedMax = min === String(DISCOUNT_SLIDER_MAX) ? "" : min;
        min = swappedMin;
        max = swappedMax;
      }
      return { minDiscount: min, maxDiscount: max };
    }

    function normalizeRatingValue(value) {
      var number = Number(value);
      if (!Number.isFinite(number) || number <= 0) return "0";
      var nearest = RATING_STEPS[1];
      RATING_STEPS.slice(1).forEach(function (step) {
        if (Math.abs(step - number) < Math.abs(nearest - number)) nearest = step;
      });
      return String(nearest);
    }

    function normalizeSort(value, fallback) {
      var key = String(value || "");
      return SORT_VALUES.indexOf(key) >= 0 ? key : (fallback || "relevance");
    }

    function normalizeExploreSort(value) {
      var key = String(value || "");
      return EXPLORE_SORT_VALUES.indexOf(key) >= 0 ? key : "cluster";
    }

    function normalizeListSort(value) {
      return normalizeSort(value, "river");
    }

    function defaultExploreFilters() {
      return normalizeRiverFilters({ sort: "river" });
    }

    function defaultPortalSettings() {
      return {
        displayTraditionalNames: false,
        hideNegative: false,
        detailLayout: "interleaved",
        exploreDefaults: defaultExploreFilters(),
        exploreSort: "cluster",
        tagBlacklist: [],
        adultEnabled: false
      };
    }

    function systemListDefaults(id) {
      return SYSTEM_LIST_DEFAULTS[String(id)] || null;
    }

    function normalizeListColor(value) {
      var key = String(value || "").trim().toLowerCase();
      return LIST_COLORS.some(function (color) { return color.key === key; }) ? key : "blue";
    }

    function listColorClass(list) {
      return list && isListRiver(list) ? "list-color-" + normalizeListColor(list.color) : "";
    }

    function isListRiver(river) {
      return !!(river && (river.kind === "list" || systemListDefaults(river.id)));
    }

    function listRivers() {
      return rivers.filter(isListRiver);
    }

    function listColorLabel(value) {
      var found = LIST_COLORS.find(function (color) { return color.key === value; });
      return found ? found.label : "藍色";
    }

    function listDefaultTitle(id) {
      var defaults = systemListDefaults(id);
      return defaults ? defaults.title : "新清單";
    }

    function listDefaultColor(id) {
      var defaults = systemListDefaults(id);
      return defaults ? defaults.color : "blue";
    }

    function listDefaultRead(id) {
      var defaults = systemListDefaults(id);
      return defaults ? defaults.markRead : false;
    }

    function listDefaultRecommended(id) {
      var defaults = systemListDefaults(id);
      return defaults ? defaults.recommended : false;
    }

    function normalizeExploreDefaults(value) {
      var normalized = normalizeRiverFilters(value && typeof value === "object" ? value : {});
      normalized.q = "";
      normalized.topics = [];
      normalized.topicMode = "any";
      normalized.authors = [];
      normalized.favoritesOnly = false;
      normalized.sort = "river";
      return normalized;
    }

    function normalizePortalSettings(value) {
      var source = value && typeof value === "object" ? value : {};
      return {
        displayTraditionalNames: source.displayTraditionalNames === true,
        hideNegative: source.hideNegative === true,
        detailLayout: source.detailLayout === "separated" ? "separated" : "interleaved",
        exploreDefaults: normalizeExploreDefaults(source.exploreDefaults),
        exploreSort: normalizeExploreSort(source.exploreSort),
        tagBlacklist: uniqueTopicValues(source.tagBlacklist).sort(function (a, b) { return a.localeCompare(b, "zh-Hant"); }),
        adultEnabled: source.adultEnabled === true
      };
    }

    function uniqueTopicValues(values) {
      var seen = new Set();
      var result = [];
      (Array.isArray(values) ? values : []).forEach(function (value) {
        var text = String(value || "").trim();
        var key = normalizeText(text);
        if (!key || seen.has(key)) return;
        seen.add(key);
        result.push(text);
      });
      return result;
    }

    function buildTopicGroups(game) {
      var seen = new Set();
      return [
        topicGroup("genre", game.genres, seen),
        topicGroup("tag", game.tags, seen),
        topicGroup("category", game.categories, seen)
      ].filter(function (group) { return group.values.length; });
    }

    function topicGroup(kind, values, seen) {
      var valuesResult = [];
      var keys = [];
      var local = new Set();
      (Array.isArray(values) ? values : []).forEach(function (value) {
        var text = String(value || "").trim();
        var key = normalizeText(text);
        if (!key || local.has(key) || seen.has(key)) return;
        local.add(key);
        seen.add(key);
        valuesResult.push(text);
        keys.push(key);
      });
      return { kind: kind, values: valuesResult, keys: keys };
    }

    function escapeHtml(value) {
      return String(value === null || value === undefined ? "" : value)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/\"/g, "&quot;")
        .replace(/'/g, "&#39;");
    }

    function showPortalToast(message) {
      var toast = document.getElementById("portalToast");
      if (!toast) return;
      if (portalToastTimer) clearTimeout(portalToastTimer);
      toast.textContent = String(message || "");
      toast.classList.add("show");
      portalToastTimer = setTimeout(function () { toast.classList.remove("show"); }, 3200);
    }

    function exploreDefaultsSummary(filters) {
      var normalized = normalizeExploreDefaults(filters);
      var parts = [];
      if (normalized.price === "free") parts.push("免費");
      if (normalized.price === "paid") parts.push("付費");
      var priceText = priceRangeText(normalized.minPrice, normalized.maxPrice);
      if (priceText !== "不限") parts.push("價格 " + priceText);
      var discountText = discountRangeText(normalized.minDiscount, normalized.maxDiscount);
      if (normalized.saleOnly) parts.push(discountText !== "不限" ? "特價 " + discountText : "只看特價");
      else if (discountText !== "不限") parts.push("折扣 " + discountText);
      if (normalized.rating !== "0") parts.push("好評 " + normalized.rating + "% 以上");
      if (normalized.minYear || normalized.maxYear) parts.push("年份 " + (normalized.minYear || "不限") + "～" + (normalized.maxYear || "不限"));
      if (normalized.language !== "all") parts.push(languageLabel(normalized.language));
      if (normalized.demoOnly) parts.push("有試玩版");
      return parts.length ? parts.join("、") : "無額外限制";
    }

    function renderSettingsPanel() {
      if (!el || !el.settingsBackdrop) return;
      renderSettingsPage();
      document.querySelectorAll('input[name="settingsNameMode"]').forEach(function (input) {
        input.checked = input.value === (portalSettings.displayTraditionalNames ? "traditional" : "original");
      });
      document.querySelectorAll('input[name="settingsDetailLayout"]').forEach(function (input) {
        input.checked = input.value === portalSettings.detailLayout;
      });
      document.querySelectorAll('input[name="settingsExploreSort"]').forEach(function (input) {
        input.checked = input.value === normalizeExploreSort(portalSettings.exploreSort);
      });
      el.settingsHideSpoilers.checked = portalSettings.hideNegative;
      el.settingsAdultEnabled.checked = portalSettings.adultEnabled;
      el.settingsExploreSummary.textContent = exploreDefaultsSummary(portalSettings.exploreDefaults);
      renderRemoteSyncPanel();
      var available = allTopicNames().filter(function (value) { return !isTagBlacklisted(value); });
      el.settingsBlacklistSelect.innerHTML = available.length ? available.map(function (value) {
        return '<option value="' + escapeHtml(value) + '">' + escapeHtml(value) + '</option>';
      }).join("") : '<option value="">沒有可加入的標籤</option>';
      el.settingsBlacklistAdd.disabled = !available.length;
      el.settingsBlacklistList.innerHTML = portalSettings.tagBlacklist.length ? portalSettings.tagBlacklist.map(function (value) {
        return '<span class="blacklist-chip">' + escapeHtml(value) + '<button type="button" data-remove-blacklist="' + escapeHtml(value) + '" aria-label="從黑名單移除 ' + escapeHtml(value) + '">×</button></span>';
      }).join("") : '<span class="meta-line">目前沒有自訂黑名單</span>';
      if (el.createListColor) {
        el.createListColor.innerHTML = LIST_COLORS.map(function (color) {
          return '<option value="' + escapeHtml(color.key) + '">' + escapeHtml(color.label) + '</option>';
        }).join("");
      }
      renderListManager();
    }

    function renderSettingsPage() {
      var pages = ["display", "explore", "lists", "sync"];
      if (pages.indexOf(settingsPage) < 0) settingsPage = "display";
      if (el.settingsTabs) {
        Array.prototype.forEach.call(el.settingsTabs.querySelectorAll("[data-settings-page]"), function (button) {
          var active = button.getAttribute("data-settings-page") === settingsPage;
          button.classList.toggle("active", active);
          button.setAttribute("aria-selected", String(active));
        });
      }
      Array.prototype.forEach.call(document.querySelectorAll("[data-settings-page-content]"), function (page) {
        page.hidden = page.getAttribute("data-settings-page-content") !== settingsPage;
      });
    }

    function setSettingsPage(page) {
      if (["display", "explore", "lists", "sync"].indexOf(String(page)) < 0) return;
      settingsPage = String(page);
      renderSettingsPage();
    }

    function listById(id) {
      var value = String(id || "");
      return listRivers().find(function (river) { return river.id === value; }) || null;
    }

    function renderListManager() {
      if (!el || !el.settingsListSelect) return;
      var lists = listRivers().slice().sort(riverOrder);
      var selected = listById(settingsSelectedListId);
      if (!selected && lists.length) {
        selected = lists[0];
        settingsSelectedListId = selected.id;
      }
      el.settingsListSelect.innerHTML = lists.length ? lists.map(function (list) {
        return '<option value="' + escapeHtml(list.id) + '">' + escapeHtml(displayRiverTitle(list)) + '（' + formatNumber(list.ids.length) + '）</option>';
      }).join("") : '<option value="">尚未建立清單</option>';
      el.settingsListSelect.value = selected ? selected.id : "";
      el.settingsListColor.innerHTML = LIST_COLORS.map(function (color) {
        return '<option value="' + escapeHtml(color.key) + '">' + escapeHtml(color.label) + '</option>';
      }).join("");
      if (selected) {
        el.settingsListName.value = selected.title;
        el.settingsListColor.value = normalizeListColor(selected.color);
        el.settingsListRead.checked = !!selected.markRead;
        el.settingsListRecommended.checked = !!selected.recommended;
        el.settingsListSummary.textContent = displayRiverTitle(selected) + "　" + formatNumber(selected.ids.length) + " 款遊戲" + (selected.markRead ? "　清單內容算已讀" : "") + (selected.recommended ? "　會影響探索推薦" : "");
      } else {
        el.settingsListName.value = "";
        el.settingsListColor.value = "blue";
        el.settingsListRead.checked = false;
        el.settingsListRecommended.checked = false;
        el.settingsListSummary.textContent = "請先建立清單";
      }
      el.settingsSaveList.disabled = !selected;
      el.settingsDeleteList.disabled = !selected || isProtectedRiver(selected.id);
      var targetOptions = lists.filter(function (list) { return !selected || list.id !== selected.id; });
      el.settingsListActionTarget.innerHTML = targetOptions.length ? targetOptions.map(function (list) {
        return '<option value="' + escapeHtml(list.id) + '">' + escapeHtml(displayRiverTitle(list)) + '</option>';
      }).join("") : '<option value="">沒有其他清單</option>';
      el.settingsListActionTarget.disabled = !targetOptions.length;
      if (!selected) {
        el.settingsListItems.innerHTML = '<div class="list-manager-summary">建立清單後，可在這裡整理遊戲。</div>';
        return;
      }
      var query = normalizeText(settingsListItemQuery);
      var matched = selected.ids.map(function (id, index) {
        return { id: id, index: index, game: gameMap[id] };
      }).filter(function (entry) {
        if (!query) return true;
        return entry.id.indexOf(query) >= 0 || normalizeText(entry.game ? entry.game.name : "").indexOf(query) >= 0;
      });
      var shown = matched.slice(0, settingsListVisibleCount);
      var rows = shown.map(function (entry) {
        var name = entry.game ? entry.game.name : "未知遊戲（" + entry.id + "）";
        return '<div class="list-item"><span class="list-item-number">' + escapeHtml(String(entry.index + 1)) + '</span><span class="list-item-name" title="' + escapeHtml(name + "　App ID " + entry.id) + '">' + escapeHtml(name) + '</span><span class="list-item-actions"><button type="button" class="button" data-list-move-up="' + escapeHtml(String(entry.index)) + '" aria-label="上移">↑</button><button type="button" class="button" data-list-move-down="' + escapeHtml(String(entry.index)) + '" aria-label="下移">↓</button><button type="button" class="button" data-list-copy-item="' + escapeHtml(String(entry.index)) + '"' + (el.settingsListActionTarget.disabled ? ' disabled' : '') + '>複製</button><button type="button" class="button" data-list-move-item="' + escapeHtml(String(entry.index)) + '"' + (el.settingsListActionTarget.disabled ? ' disabled' : '') + '>移動</button><button type="button" class="button list-remove" data-list-remove-item="' + escapeHtml(String(entry.index)) + '">刪除</button></span></div>';
      });
      if (matched.length > shown.length) rows.push('<button type="button" class="button" data-list-load-more>顯示更多（還有 ' + formatNumber(matched.length - shown.length) + ' 款）</button>');
      el.settingsListItems.innerHTML = rows.length ? rows.join("") : '<div class="list-manager-summary">找不到符合條件的遊戲。</div>';
    }

    function openCreateListDialog() {
      if (!el.createListDialog) return;
      el.createListName.value = "";
      el.createListColor.value = "blue";
      el.createListRead.checked = false;
      el.createListRecommended.checked = false;
      el.createListDialog.hidden = false;
      el.createListName.focus();
    }

    function closeCreateListDialog() {
      if (el.createListDialog) el.createListDialog.hidden = true;
    }

    function createList() {
      var title = String(el.createListName.value || "").trim() || "新清單";
      var now = Date.now();
      var id = "list-" + now + "-" + Math.floor(Math.random() * 1000000);
      var list = {
        id: id,
        title: title,
        kind: "list",
        color: normalizeListColor(el.createListColor.value),
        markRead: !!el.createListRead.checked,
        recommended: !!el.createListRecommended.checked,
        listType: "custom",
        listSort: "river",
        filters: normalizeRiverFilters({ sort: "river" }),
        ids: [],
        position: null,
        createdAt: now,
        updatedAt: now,
        isDefault: false,
        config: {
          listType: "custom",
          color: normalizeListColor(el.createListColor.value),
          markRead: !!el.createListRead.checked,
          recommended: !!el.createListRecommended.checked,
          sort: "river"
        }
      };
      rivers.push(list);
      rivers.sort(riverOrder);
      settingsSelectedListId = id;
      saveRivers();
      prepareExploreRiver();
      renderListManager();
      renderRivers();
      closeCreateListDialog();
      showPortalToast("已建立清單「" + title + "」");
    }

    function saveSelectedListSettings() {
      var list = listById(settingsSelectedListId);
      if (!list) return;
      var title = String(el.settingsListName.value || "").trim();
      if (systemListDefaults(list.id)) title = listDefaultTitle(list.id);
      if (!title) {
        showPortalToast("清單名稱不能是空白");
        el.settingsListName.focus();
        return;
      }
      list.title = title;
      list.color = normalizeListColor(el.settingsListColor.value);
      list.markRead = !!el.settingsListRead.checked;
      list.recommended = !!el.settingsListRecommended.checked;
      list.updatedAt = Date.now();
      invalidateFixedReadIds();
      saveRivers();
      prepareExploreRiver();
      renderListManager();
      render();
      showPortalToast("已保存清單設定");
    }

    function deleteSelectedList() {
      var list = listById(settingsSelectedListId);
      if (!list || isProtectedRiver(list.id)) return;
      if (!window.confirm("確定刪除清單「" + displayRiverTitle(list) + "」？清單中的遊戲不會從資料庫刪除。")) return;
      rivers = rivers.filter(function (river) { return river.id !== list.id; });
      if (state.riverId === list.id) {
        state = restoreRiverFilters({ sort: "river" });
        state.riverId = "explore";
        state.detailId = "";
      detailEssayTab = "player";
        syncUrl(true);
      }
      settingsSelectedListId = "";
      saveRivers();
      renderSettingsPanel();
      render();
      showPortalToast("已刪除清單");
    }

    function afterListMutation(message) {
      invalidateFixedReadIds();
      rivers.sort(riverOrder);
      prepareExploreRiver();
      reconcileDynamicRivers();
      saveRivers();
      renderSettingsPanel();
      render();
      if (message) showPortalToast(message);
    }

    function mutateSelectedList(mutator) {
      var list = listById(settingsSelectedListId);
      if (!list) return;
      var currentId = list.position === null ? "" : (list.ids[list.position] || "");
      mutator(list);
      if (currentId && list.ids.indexOf(currentId) >= 0) list.position = list.ids.indexOf(currentId);
      else if (!list.ids.length) list.position = null;
      else if (list.position === null || list.position >= list.ids.length) list.position = list.ids.length - 1;
      list.updatedAt = Date.now();
      afterListMutation();
    }

    function moveSelectedListItem(index, direction) {
      var list = listById(settingsSelectedListId);
      var targetIndex = Number(index) + Number(direction);
      if (!list || !Number.isInteger(Number(index)) || Number(index) < 0 || targetIndex < 0 || targetIndex >= list.ids.length) return;
      mutateSelectedList(function (selected) {
        var item = selected.ids[Number(index)];
        selected.ids[Number(index)] = selected.ids[targetIndex];
        selected.ids[targetIndex] = item;
      });
    }

    function removeSelectedListItem(index) {
      var list = listById(settingsSelectedListId);
      index = Number(index);
      if (!list || !Number.isInteger(index) || index < 0 || index >= list.ids.length) return;
      var removed = list.ids[index];
      mutateSelectedList(function (selected) {
        selected.ids.splice(index, 1);
        if (selected.id === "favorites") favorites.delete(removed);
      });
      if (list.id === "favorites") syncFavoriteRiver();
    }

    function copyOrMoveSelectedListItem(index, move) {
      var source = listById(settingsSelectedListId);
      var target = listById(el.settingsListActionTarget.value);
      index = Number(index);
      if (!source || !target || source.id === target.id || !Number.isInteger(index) || index < 0 || index >= source.ids.length) return;
      var id = source.ids[index];
      if (target.ids.indexOf(id) < 0) target.ids.push(id);
      if (target.id === "favorites") favorites.add(id);
      if (move) {
        source.ids.splice(index, 1);
        if (source.id === "favorites") favorites.delete(id);
      }
      if (!source.ids.length) source.position = null;
      if (source.position !== null && source.position >= source.ids.length) source.position = source.ids.length - 1;
      source.updatedAt = Date.now();
      target.updatedAt = Date.now();
      if (source.id === "favorites" || target.id === "favorites") syncFavoriteRiver();
      afterListMutation(move ? "已移動遊戲到「" + displayRiverTitle(target) + "」" : "已複製遊戲到「" + displayRiverTitle(target) + "」");
    }

    function buildOriginalNameIndex() {
      var index = Object.create(null);
      games.forEach(function (game) {
        var key = game.nameKey;
        if (key && !index[key]) index[key] = game.appid;
      });
      return index;
    }

    function importedAppIdFromLine(line, nameIndex) {
      var value = String(line || "").trim();
      if (!value) return "";
      var urlMatch = value.match(/\/(?:app|games)\/(\d{1,9})(?:\/|[?#]|$)/i);
      if (urlMatch && gameMap[urlMatch[1]]) return urlMatch[1];
      if (/^\d{1,9}$/.test(value) && gameMap[value]) return value;
      return nameIndex[normalizeText(value)] || "";
    }

    function parseTextListImport(rawText, list) {
      var nameIndex = buildOriginalNameIndex();
      var incoming = [];
      var seen = new Set();
      var unmatched = [];
      String(rawText || "").split(/\r?\n/).forEach(function (line) {
        var trimmed = line.trim();
        if (!trimmed) return;
        var appid = importedAppIdFromLine(trimmed, nameIndex);
        if (!appid) { unmatched.push(trimmed); return; }
        if (seen.has(appid)) return;
        seen.add(appid);
        incoming.push(appid);
      });
      var existing = list ? new Set(list.ids) : new Set();
      return {
        ids: incoming,
        added: incoming.filter(function (appid) { return !existing.has(appid); }),
        duplicate: incoming.filter(function (appid) { return existing.has(appid); }),
        unmatched: unmatched
      };
    }

    function previewTextListImport() {
      var list = listById(settingsSelectedListId);
      if (!list) {
        el.settingsListImportStatus.textContent = "請先建立或選擇清單";
        if (el.settingsApplyListImport) el.settingsApplyListImport.disabled = true;
        return;
      }
      listImportPreview = parseTextListImport(el.settingsListImportText.value, list);
      el.settingsListImportPreview.textContent = "將新增 " + formatNumber(listImportPreview.added.length) + " 款；重複 " + formatNumber(listImportPreview.duplicate.length) + " 款；無法匹配 " + formatNumber(listImportPreview.unmatched.length) + " 行。套用策略：新增，不刪除。";
      el.settingsListImportStatus.textContent = listImportPreview.unmatched.length ? "請確認無法匹配的內容是否要修正後再預覽。" : "預覽完成，按「確認新增」才會寫入。";
      el.settingsApplyListImport.disabled = !listImportPreview.added.length;
    }

    function applyTextListImport() {
      var list = listById(settingsSelectedListId);
      if (!listImportPreview || !list) return;
      listImportPreview.added.forEach(function (appid) { list.ids.push(appid); });
      if (list.id === "favorites") {
        listImportPreview.added.forEach(function (appid) { favorites.add(appid); });
        syncFavoriteRiver();
      }
      list.updatedAt = Date.now();
      afterListMutation("已新增 " + formatNumber(listImportPreview.added.length) + " 款到「" + displayRiverTitle(list) + "」");
      el.settingsListImportText.value = "";
      el.settingsListImportPreview.textContent = "已套用：新增 " + formatNumber(listImportPreview.added.length) + " 款，重複 " + formatNumber(listImportPreview.duplicate.length) + " 款，忽略 " + formatNumber(listImportPreview.unmatched.length) + " 行。";
      el.settingsListImportStatus.textContent = "匯入完成";
      el.settingsApplyListImport.disabled = true;
      listImportPreview = null;
    }

    function decodeMhtmlQuotedPrintable(value) {
      return String(value || "").replace(/=\r?\n/g, "").replace(/=([0-9a-f]{2})/gi, function (_, hex) {
        return String.fromCharCode(parseInt(hex, 16));
      });
    }

    function parseOwnedMhtml(value) {
      var source = decodeMhtmlQuotedPrintable(value);
      var ids = [];
      var seen = new Set();
      function add(raw) {
        var appid = String(raw || "");
        if (/^\d{1,9}$/.test(appid) && gameMap[appid] && !seen.has(appid)) {
          seen.add(appid);
          ids.push(appid);
        }
      }
      var patterns = [
        /data-(?:ds-)?appid\s*=\s*["']?(\d{1,9})/gi,
        /\/(?:app|games)\/(\d{1,9})(?:\/|[?#]|$)/gi,
        /["']appid["']?\s*[:=]\s*["']?(\d{1,9})/gi
      ];
      patterns.forEach(function (pattern) {
        var match;
        while ((match = pattern.exec(source))) add(match[1]);
      });
      var marker = source.search(/g_rgOwnedApps|g_rgAppInfo|games_list_rows/i);
      if (marker >= 0) {
        var chunk = source.slice(marker, marker + 2000000);
        var numbers = chunk.match(/\b\d{2,9}\b/g) || [];
        numbers.forEach(function (number) { if (gameMap[number]) add(number); });
      }
      var steamIdMatch = source.match(/(?:g_steamID|steamid|steamID64)[^0-9]{0,30}(\d{17})/i) || source.match(/\/profiles\/(\d{17})/i);
      return { appids: ids, steamId64: steamIdMatch ? steamIdMatch[1] : "" };
    }

    function setManualImportStatus(message, isError) {
      if (!el.settingsManualImportStatus) return;
      el.settingsManualImportStatus.textContent = String(message || "");
      el.settingsManualImportStatus.style.color = isError ? "var(--danger)" : "";
    }

    function updateWishlistApiLink() {
      var steamId = String(el.settingsSteamId64.value || "").trim();
      settingsOwnedImportSteamId = /^\d{10,20}$/.test(steamId) ? steamId : "";
      if (!settingsOwnedImportSteamId) {
        el.settingsWishlistApiLink.hidden = true;
        el.settingsWishlistApiLink.removeAttribute("href");
        return;
      }
      var url = "https://api.steampowered.com/IWishlistService/GetWishlist/v1/?steamid=" + encodeURIComponent(settingsOwnedImportSteamId);
      el.settingsWishlistApiLink.href = url;
      el.settingsWishlistApiLink.textContent = "開啟願望清單 JSON（" + settingsOwnedImportSteamId + "）";
      el.settingsWishlistApiLink.hidden = false;
    }

    function readImportFile(file, onText, onError) {
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function (event) {
        onText(String(event.target.result || ""));
      };
      reader.onerror = function () { if (onError) onError(); };
      reader.readAsText(file);
    }

    function previewOwnedMhtmlText(rawText) {
      var result = parseOwnedMhtml(rawText);
      ownedImportPreview = { ids: result.appids.slice(), steamId64: result.steamId64 };
      if (result.steamId64) {
        el.settingsSteamId64.value = result.steamId64;
        updateWishlistApiLink();
      }
      if (!result.appids.length) {
        el.settingsOwnedImportPreview.textContent = "找不到本站遊戲 App ID；請確認 Steam 遊戲頁已拉到底後再另存。";
        el.settingsApplyOwnedMhtml.disabled = true;
        setManualImportStatus("預覽失敗，尚未修改已購買清單", true);
        return;
      }
      var existing = listById("owned");
      var oldIds = existing ? new Set(existing.ids) : new Set();
      var duplicate = result.appids.filter(function (id) { return oldIds.has(id); }).length;
      var removed = existing ? existing.ids.filter(function (id) { return result.appids.indexOf(id) < 0; }).length : 0;
      el.settingsOwnedImportPreview.textContent = "將取代已購買清單：匯入 " + formatNumber(result.appids.length) + " 款；目前重複 " + formatNumber(duplicate) + " 款；會移除 " + formatNumber(removed) + " 款。" + (result.steamId64 ? " 已偵測 SteamID64。" : "");
      el.settingsApplyOwnedMhtml.disabled = false;
      setManualImportStatus("預覽完成，按「確認取代」才會寫入。", false);
    }

    function applyOwnedMhtmlImport() {
      if (!ownedImportPreview) return;
      var syncResult = syncImportedRiver("owned", ownedImportPreview.ids);
      prepareExploreRiver();
      renderSettingsPanel();
      render();
      el.settingsOwnedMhtmlText.value = "";
      el.settingsApplyOwnedMhtml.disabled = true;
      setManualImportStatus("已取代已購買清單：" + formatNumber(syncResult.total) + " 款；新增 " + formatNumber(syncResult.added) + " 款，移除 " + formatNumber(syncResult.removed) + " 款" + (ownedImportPreview.steamId64 ? "；已取得 SteamID64" : ""));
      ownedImportPreview = null;
    }

    function importOwnedMhtml(file) {
      if (!file) return;
      readImportFile(file, previewOwnedMhtmlText, function () { setManualImportStatus("無法讀取 MHTML 檔案", true); });
    }

    function collectWishlistJsonAppIds(value, result, seen, depth) {
      if (depth > 8 || value === null || value === undefined) return;
      if (typeof value === "number" || typeof value === "string") {
        var text = String(value).trim();
        var urlMatch = text.match(/\/(?:app|games)\/(\d{1,9})(?:\/|[?#]|$)/i);
        var appid = urlMatch ? urlMatch[1] : text;
        if (/^\d{1,9}$/.test(appid) && gameMap[appid] && !seen.has(appid)) {
          seen.add(appid);
          result.push(appid);
        }
        return;
      }
      if (Array.isArray(value)) {
        value.forEach(function (item) { collectWishlistJsonAppIds(item, result, seen, depth + 1); });
        return;
      }
      Object.keys(value).forEach(function (key) {
        if (/^\d{1,9}$/.test(key) && gameMap[key] && !seen.has(key)) {
          seen.add(key);
          result.push(key);
        }
        if (/^(?:app_?id|id)$/i.test(key) || /^\d{1,9}$/.test(key)) collectWishlistJsonAppIds(value[key], result, seen, depth + 1);
        else if (value[key] && typeof value[key] === "object") collectWishlistJsonAppIds(value[key], result, seen, depth + 1);
      });
    }

    function previewWishlistJsonText() {
      var parsed;
      try { parsed = JSON.parse(String(el.settingsWishlistJson.value || "")); }
      catch (error) {
        wishlistImportPreview = null;
        el.settingsWishlistImportPreview.textContent = "內容不是有效的 JSON。";
        el.settingsApplyWishlistJson.disabled = true;
        setManualImportStatus("預覽失敗，尚未修改願望清單", true);
        return;
      }
      var ids = [];
      collectWishlistJsonAppIds(parsed, ids, new Set(), 0);
      if (!ids.length) {
        wishlistImportPreview = null;
        el.settingsWishlistImportPreview.textContent = "JSON 中沒有匹配到本站遊戲 App ID。";
        el.settingsApplyWishlistJson.disabled = true;
        setManualImportStatus("預覽失敗，尚未修改願望清單", true);
        return;
      }
      var existing = listById("wishlist");
      var oldIds = existing ? new Set(existing.ids) : new Set();
      var duplicate = ids.filter(function (id) { return oldIds.has(id); }).length;
      var removed = existing ? existing.ids.filter(function (id) { return ids.indexOf(id) < 0; }).length : 0;
      wishlistImportPreview = { ids: ids.slice() };
      el.settingsWishlistImportPreview.textContent = "將取代願望清單：匯入 " + formatNumber(ids.length) + " 款；目前重複 " + formatNumber(duplicate) + " 款；會移除 " + formatNumber(removed) + " 款。";
      el.settingsApplyWishlistJson.disabled = false;
      setManualImportStatus("預覽完成，按「確認取代」才會寫入。", false);
    }

    function applyWishlistJsonImport() {
      if (!wishlistImportPreview) return;
      var syncResult = syncImportedRiver("wishlist", wishlistImportPreview.ids);
      prepareExploreRiver();
      renderSettingsPanel();
      render();
      el.settingsWishlistJson.value = "";
      el.settingsApplyWishlistJson.disabled = true;
      setManualImportStatus("已取代願望清單：" + formatNumber(syncResult.total) + " 款；新增 " + formatNumber(syncResult.added) + " 款，移除 " + formatNumber(syncResult.removed) + " 款");
      wishlistImportPreview = null;
    }

    function openSettings(page) {
      hideScreenshotHoverPreview();
      if (page) setSettingsPage(page);
      renderSettingsPanel();
      el.settingsClearReadConfirm.hidden = true;
      el.settingsBackdrop.hidden = false;
      document.body.style.overflow = "hidden";
      el.settingsClose.focus();
    }

    function closeSettings() {
      if (!el || !el.settingsBackdrop || el.settingsBackdrop.hidden) return;
      el.settingsBackdrop.hidden = true;
      document.body.style.overflow = "";
      if (el.settingsButton) el.settingsButton.focus();
    }

    function settingsVisibilityChanged(message) {
      refreshSettingsCaches();
      state.topics = new Set(Array.from(state.topics).filter(function (value) { return !isTagBlacklisted(value); }));
      topicCounts = countTopicValues();
      pendingRiverSourceIds = null;
      riverVisibleCount = loadBatchSize;
      if (state.detailId && !gameAllowedBySettings(gameMap[state.detailId])) {
        state.detailId = "";
      detailEssayTab = "player";
        syncUrl(true);
      }
      renderSettingsPanel();
      render();
      if (message) showPortalToast(message);
    }

    function captureExploreDefaults() {
      portalSettings.exploreDefaults = normalizeExploreDefaults(snapshotFilters());
      savePortalSettings();
      if (state.riverId === "explore") prepareExploreRiver(state.detailId);
      renderSettingsPanel();
      showPortalToast("已保存探索河道的啟動篩選");
    }

    function clearExploreDefaults() {
      portalSettings.exploreDefaults = defaultExploreFilters();
      savePortalSettings();
      if (state.riverId === "explore") prepareExploreRiver(state.detailId);
      renderSettingsPanel();
      showPortalToast("已清除探索河道的啟動篩選");
    }

    function addBlacklistTag(value) {
      var tag = String(value || "").trim();
      if (!tag || isTagBlacklisted(tag)) return;
      portalSettings.tagBlacklist.push(tag);
      savePortalSettings();
      settingsVisibilityChanged("已隱藏標籤「" + tag + "」及相關遊戲");
    }

    function removeBlacklistTag(value) {
      var key = normalizeText(value);
      portalSettings.tagBlacklist = portalSettings.tagBlacklist.filter(function (tag) { return normalizeText(tag) !== key; });
      savePortalSettings();
      settingsVisibilityChanged("已從標籤黑名單移除「" + value + "」");
    }

    function clearReadHistory() {
      readGames.clear();
      readGamesVersion += 1;
      saveReadGames();
      prepareExploreRiver();
      el.settingsClearReadConfirm.hidden = true;
      render();
      showPortalToast("已清除手動閱讀紀錄");
    }

    function safeUrl(value) {
      var url = String(value || "");
      return /^https?:\/\//i.test(url) ? url : "";
    }

    function openPortalDatabase() {
      return new Promise(function (resolve, reject) {
        if (!window.indexedDB) {
          reject(new Error("此瀏覽器不支援 IndexedDB"));
          return;
        }
        var request;
        try {
          request = window.indexedDB.open("steam_portal_state", 1);
        } catch (error) {
          reject(error);
          return;
        }
        request.onupgradeneeded = function (event) {
          var database = event.target.result;
          if (!database.objectStoreNames.contains("key_value")) database.createObjectStore("key_value");
        };
        request.onsuccess = function (event) { resolve(event.target.result); };
        request.onerror = function () { reject(request.error || new Error("IndexedDB 開啟失敗")); };
        request.onblocked = function () { reject(new Error("IndexedDB 被其他分頁鎖定")); };
      });
    }

    function markStorageFailure() {
      storageWorks = false;
      updateStorageNote();
    }

    function safeStorageGet(key) {
      return storageReadyPromise.then(function (database) {
        return new Promise(function (resolve, reject) {
          var transaction = database.transaction(["key_value"], "readonly");
          var request = transaction.objectStore("key_value").get(String(key));
          request.onsuccess = function () {
            resolve(request.result === undefined ? null : String(request.result));
          };
          request.onerror = function () { reject(request.error || new Error("IndexedDB 讀取失敗")); };
        });
      }).catch(function () {
        markStorageFailure();
        return null;
      });
    }

    function safeStorageSet(key, value) {
      storageWriteQueue = storageWriteQueue.catch(function () {}).then(function () {
        return storageReadyPromise.then(function (database) {
          return new Promise(function (resolve, reject) {
            var transaction = database.transaction(["key_value"], "readwrite");
            var request = transaction.objectStore("key_value").put(String(value), String(key));
            request.onsuccess = function () { resolve(); };
            request.onerror = function () { reject(request.error || new Error("IndexedDB 寫入失敗")); };
          });
        });
      }).catch(function () {
        markStorageFailure();
      });
      return storageWriteQueue;
    }

    function toEpochSeconds(value) {
      var number = Number(value);
      if (!Number.isFinite(number) || number <= 0) return null;
      return number > 100000000000 ? Math.floor(number / 1000) : Math.floor(number);
    }

    function parsePriceText(value) {
      var match = String(value || "").replace(/,/g, "").match(/\d+(?:\.\d+)?/);
      return match ? Number(match[0]) : null;
    }

    function normalizeSaleCheck(record) {
      if (!record || typeof record !== "object") return null;
      var priceValue = record.priceValue === null || record.priceValue === undefined ? null : Number(record.priceValue);
      var originalValue = record.originalValue === null || record.originalValue === undefined ? null : Number(record.originalValue);
      return {
        status: String(record.status || "unknown"),
        saleEnd: toEpochSeconds(record.saleEnd),
        priceCurrent: String(record.priceCurrent || ""),
        priceOriginal: String(record.priceOriginal || ""),
        priceValue: Number.isFinite(priceValue) ? priceValue : null,
        originalValue: Number.isFinite(originalValue) ? originalValue : null,
        discountPercent: Number(record.discountPercent || 0),
        syncedAt: Number(record.syncedAt || 0)
      };
    }

    function priceSnapshotRequestUrl() {
      var separator = PRICE_SNAPSHOT_URL.indexOf("?") >= 0 ? "&" : "?";
      return PRICE_SNAPSHOT_URL + separator + "v=" + encodeURIComponent(String(Date.now()));
    }

    function parsePriceSnapshotPayload(payload) {
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
        return { ok: false, status: "unavailable", generatedAt: 0, itemCount: 0, items: Object.create(null), error: "price.json 格式不是物件" };
      }
      var generatedAt = Date.parse(String(payload.generated_at || ""));
      if (!Number.isFinite(generatedAt)) {
        return { ok: false, status: "unavailable", generatedAt: 0, itemCount: 0, items: Object.create(null), error: "price.json 缺少有效更新時間" };
      }
      var age = Date.now() - generatedAt;
      if (age > PRICE_SNAPSHOT_MAX_AGE_MS) {
        return { ok: false, status: "stale", generatedAt: generatedAt, itemCount: 0, items: Object.create(null), error: "price.json 已超過 12 小時" };
      }
      if (age < -5 * 60 * 1000) {
        return { ok: false, status: "unavailable", generatedAt: generatedAt, itemCount: 0, items: Object.create(null), error: "price.json 更新時間在未來" };
      }
      var sourceItems = payload.items;
      if (!sourceItems || typeof sourceItems !== "object" || Array.isArray(sourceItems)) {
        return { ok: false, status: "unavailable", generatedAt: generatedAt, itemCount: 0, items: Object.create(null), error: "price.json 缺少 items" };
      }
      var items = Object.create(null);
      Object.keys(sourceItems).forEach(function (appid) {
        var normalized = normalizeSaleCheck(sourceItems[appid]);
        if (normalized) items[String(appid)] = normalized;
      });
      var itemCount = Object.keys(items).length;
      if (!itemCount) {
        return { ok: false, status: "unavailable", generatedAt: generatedAt, itemCount: 0, items: Object.create(null), error: "price.json 沒有有效價格資料" };
      }
      return { ok: true, status: "fresh", generatedAt: generatedAt, itemCount: itemCount, items: items, error: "" };
    }

    function fetchPriceSnapshotFromNetwork() {
      if (typeof fetch !== "function") return Promise.reject(new Error("瀏覽器不支援 fetch"));
      var controller = new AbortController();
      var timeoutId = window.setTimeout(function () { controller.abort(); }, PRICE_SNAPSHOT_REQUEST_TIMEOUT_MS);
      return fetch(priceSnapshotRequestUrl(), {
        cache: "no-store",
        headers: { Accept: "application/json" },
        signal: controller.signal
      }).then(function (response) {
        if (!response.ok) throw new Error("GitHub price.json HTTP " + response.status);
        return response.json();
      }).then(function (payload) {
        window.clearTimeout(timeoutId);
        return payload;
      }, function (error) {
        window.clearTimeout(timeoutId);
        if (error && error.name === "AbortError") throw new Error("價格同步逾時");
        throw error;
      });
    }

    function loadPriceSnapshot() {
      return fetchPriceSnapshotFromNetwork().then(parsePriceSnapshotPayload).catch(function (networkError) {
        return {
          ok: false,
          status: "unavailable",
          generatedAt: 0,
          itemCount: 0,
          items: Object.create(null),
          error: networkError && networkError.message ? String(networkError.message) : "網路請求失敗"
        };
      });
    }

    function applyPriceSnapshot(result) {
      priceSnapshotVersion += 1;
      if (!result || !result.ok) {
        priceSnapshot = {
          status: result && result.status ? result.status : "unavailable",
          generatedAt: result && Number(result.generatedAt) ? Number(result.generatedAt) : 0,
          itemCount: result && Number(result.itemCount) ? Number(result.itemCount) : 0,
          lastError: result && result.error ? String(result.error) : "無法讀取 price.json"
        };
        return;
      }
      var nextSaleChecks = Object.create(null);
      Object.keys(result.items || {}).forEach(function (appid) {
        var normalized = normalizeSaleCheck(result.items[appid]);
        if (normalized) nextSaleChecks[String(appid)] = normalized;
      });
      var itemCount = Object.keys(nextSaleChecks).length;
      if (!itemCount) {
        priceSnapshot = { status: "unavailable", generatedAt: 0, itemCount: 0, lastError: "price.json 沒有有效價格資料" };
        return;
      }
      saleChecks = nextSaleChecks;
      priceSnapshot = { status: "fresh", generatedAt: Number(result.generatedAt || 0), itemCount: itemCount, lastError: "" };
      saleSync.lastRunAt = priceSnapshot.generatedAt;
      saleSync.lastError = "";
      saleSync.lastResult = { source: "price.json", success: itemCount, failed: 0, total: itemCount };
      saveSaleChecks();
      saveSaleSyncState();
    }

    function loadSaleChecks() {
      return safeStorageGet(SALE_CHECKS_KEY).then(function (raw) {
        var result = Object.create(null);
        if (!raw) return result;
        try {
          var values = JSON.parse(raw);
          if (!values || typeof values !== "object" || Array.isArray(values)) return result;
          Object.keys(values).forEach(function (appid) {
            var normalized = normalizeSaleCheck(values[appid]);
            if (normalized) result[String(appid)] = normalized;
          });
        } catch (error) {}
        return result;
      });
    }

    function saveSaleChecks() {
      safeStorageSet(SALE_CHECKS_KEY, JSON.stringify(saleChecks));
      updateStorageNote();
    }

    function loadSaleSyncState() {
      return safeStorageGet(SALE_SYNC_STATE_KEY).then(function (raw) {
        if (!raw) return { lastRunAt: 0, lastResult: null, lastError: "", busy: false, progress: null };
        try {
          var value = JSON.parse(raw);
          return {
            lastRunAt: Number(value.lastRunAt || 0),
            lastResult: value.lastResult && typeof value.lastResult === "object" ? value.lastResult : null,
            lastError: String(value.lastError || ""),
            busy: false,
            progress: null
          };
        } catch (error) {
          return { lastRunAt: 0, lastResult: null, lastError: "", busy: false, progress: null };
        }
      });
    }

    function saveSaleSyncState() {
      safeStorageSet(SALE_SYNC_STATE_KEY, JSON.stringify({
        lastRunAt: saleSync.lastRunAt,
        lastResult: saleSync.lastResult,
        lastError: saleSync.lastError
      }));
      updateStorageNote();
    }

    function loadReadGames() {
      return safeStorageGet(READ_GAMES_KEY).then(function (raw) {
        if (!raw) return new Set();
        try {
          var values = JSON.parse(raw);
          return new Set(Array.isArray(values) ? values.map(String) : []);
        } catch (error) { return new Set(); }
      });
    }

    function saveReadGames() {
      safeStorageSet(READ_GAMES_KEY, JSON.stringify(Array.from(readGames)));
      updateStorageNote();
    }

    function loadLastExportAt() {
      return safeStorageGet(EXPORT_LAST_AT_KEY).then(function (raw) {
        var value = Number(raw || 0);
        return Number.isFinite(value) && value > 0 ? value : 0;
      });
    }

    function saveLastExportAt() {
      safeStorageSet(EXPORT_LAST_AT_KEY, String(lastExportAt || 0));
      updateStorageNote();
    }

    function normalizeRemoteSyncConfig(value) {
      var source = value && typeof value === "object" ? value : {};
      return {
        rentryUrl: normalizeRentryUrl(source.rentryUrl),
        editCode: String(source.editCode || "").trim().slice(0, 100)
      };
    }

    function loadRemoteSyncConfig() {
      return safeStorageGet(REMOTE_SYNC_CONFIG_KEY).then(function (raw) {
        if (!raw) return { rentryUrl: "", editCode: "" };
        try { return normalizeRemoteSyncConfig(JSON.parse(raw)); }
        catch (error) { return { rentryUrl: "", editCode: "" }; }
      });
    }

    function saveRemoteSyncConfig() {
      remoteSyncConfig = normalizeRemoteSyncConfig(remoteSyncConfig);
      return safeStorageSet(REMOTE_SYNC_CONFIG_KEY, JSON.stringify(remoteSyncConfig));
    }

    function setRemoteSyncStatus(message, isError) {
      remoteSyncStatus = { message: String(message || ""), isError: !!isError };
      if (!el || !el.settingsRemoteStatus) return;
      el.settingsRemoteStatus.textContent = remoteSyncStatus.message;
      el.settingsRemoteStatus.style.color = remoteSyncStatus.isError ? "var(--danger)" : "";
    }

    function updateRemoteSyncControls() {
      if (!el || !el.settingsRemotePublish) return;
      el.settingsRemotePublish.disabled = remoteSyncBusy;
      el.settingsRemoteLoad.disabled = remoteSyncBusy;
      el.settingsRemoteRollback.disabled = remoteSyncBusy || !remoteSyncManifest || !remoteSyncManifest.history.length;
      el.settingsRemoteCopy.disabled = remoteSyncBusy || !remoteSyncConfig.rentryUrl;
      el.settingsRemotePublish.textContent = remoteSyncBusy ? "同步處理中…" : "建立／更新同步";
    }

    function buildRemoteSyncLaunchUrl(rentryUrl) {
      var normalized = normalizeRentryUrl(rentryUrl);
      if (!normalized) return "";
      try {
        var url = new URL(window.location.href);
        var keepMobile = mobilePreview;
        url.search = "";
        url.hash = "";
        if (keepMobile) url.searchParams.set("mobile", "1");
        url.searchParams.set("sync", normalized);
        return url.toString();
      } catch (error) {
        return normalized;
      }
    }

    function renderRemoteSyncHistory() {
      if (!el || !el.settingsRemoteHistory) return;
      var options = [];
      if (remoteSyncManifest) {
        options.push('<option value="current">目前版本（' + escapeHtml(remoteSyncManifest.stateUpdatedAt || "最新") + '）</option>');
        remoteSyncManifest.history.forEach(function (entry, index) {
          options.push('<option value="' + escapeHtml(String(index)) + '">第 ' + formatNumber(index + 1) + ' 個舊版本（' + escapeHtml(entry.stateUpdatedAt || "未知時間") + '）</option>');
        });
      }
      el.settingsRemoteHistory.innerHTML = options.length ? options.join("") : '<option value="">尚無歷史版本</option>';
      el.settingsRemoteHistory.disabled = !remoteSyncManifest || !remoteSyncManifest.history.length || remoteSyncBusy;
      if (!remoteSyncManifest || !remoteSyncManifest.history.length) el.settingsRemoteHistory.value = "";
    }

    function renderRemoteSyncPanel() {
      if (!el || !el.settingsRemoteSyncUrl) return;
      el.settingsRemoteSyncUrl.value = remoteSyncConfig.rentryUrl;
      el.settingsRemoteShareUrl.value = remoteSyncConfig.rentryUrl ? buildRemoteSyncLaunchUrl(remoteSyncConfig.rentryUrl) : "";
      el.settingsRemoteShareUrl.hidden = false;
      setRemoteSyncStatus(remoteSyncStatus.message, remoteSyncStatus.isError);
      renderRemoteSyncHistory();
      updateRemoteSyncControls();
    }

    function updateExportButton() {
      if (!el || !el.exportStateButton) return;
      var due = !lastExportAt || Date.now() - lastExportAt >= EXPORT_DUE_INTERVAL_MS;
      el.exportStateButton.classList.toggle("export-due", due);
      el.exportStateButton.title = due ? (lastExportAt ? "距上次匯出已超過 7 天" : "尚未匯出清單 JSON") : "下載清單與閱讀狀態 JSON";
    }

    function markGameRead(id) {
      var appid = String(id || "");
      if (!appid || readGames.has(appid)) return;
      readGames.add(appid);
      readGamesVersion += 1;
      saveReadGames();
    }

    function normalizeRiverReadMode(value) {
      return value === "unread" || value === "read" ? value : "all";
    }

    function loadRiverReadMode() {
      return safeStorageGet(RIVER_READ_FILTER_KEY).then(normalizeRiverReadMode);
    }

    function saveRiverReadMode() {
      safeStorageSet(RIVER_READ_FILTER_KEY, riverReadMode);
      updateStorageNote();
    }

    function loadPortalSettings() {
      return safeStorageGet(PORTAL_SETTINGS_KEY).then(function (raw) {
        if (!raw) return defaultPortalSettings();
        try { return normalizePortalSettings(JSON.parse(raw)); }
        catch (error) { return defaultPortalSettings(); }
      });
    }

    function savePortalSettings() {
      portalSettings = normalizePortalSettings(portalSettings);
      refreshSettingsCaches();
      displayTraditionalNames = portalSettings.displayTraditionalNames;
      safeStorageSet(PORTAL_SETTINGS_KEY, JSON.stringify(portalSettings));
      updateStorageNote();
    }

    function setBackupStatus(message, isError) {
      if (!el || !el.backupStatus) return;
      el.backupStatus.textContent = String(message || "");
      el.backupStatus.style.color = isError ? "var(--danger)" : "";
    }

    function exportStatePayload() {
      var exportableRivers = rivers.map(serializeSavedRiver).filter(Boolean);
      return {
        format: STATE_EXPORT_FORMAT,
        version: STATE_EXPORT_VERSION,
        source: STATE_EXPORT_SOURCE,
        exportedAt: new Date().toISOString(),
        state: {
          readGames: Array.from(readGames).map(String).filter(function (id) { return /^\d+$/.test(id); }),
          savedRivers: exportableRivers,
          riversCollapsed: !!riversCollapsed,
          riverReadMode: riverReadMode,
          settings: normalizePortalSettings(portalSettings)
        }
      };
    }

    function exportPortalState() {
      try {
        var payload = exportStatePayload();
        var blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
        var url = URL.createObjectURL(blob);
        var link = document.createElement("a");
        link.href = url;
        var now = new Date();
        var stamp = [now.getDate(), now.getMonth() + 1].map(function (value) {
          return String(value).padStart(2, "0");
        }).join("") + "_" + [now.getHours(), now.getMinutes()].map(function (value) {
          return String(value).padStart(2, "0");
        }).join("");
        link.download = "steam_portal_" + stamp + ".json";
        link.style.display = "none";
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(function () { URL.revokeObjectURL(url); }, 0);
        lastExportAt = Date.now();
        saveLastExportAt();
        updateExportButton();
        setBackupStatus("已匯出完整 Portal JSON；匯入時會與本機資料合併");
      } catch (error) {
        setBackupStatus("匯出失敗，請確認瀏覽器允許下載檔案", true);
      }
    }

    function normalizeRentryUrl(value) {
      var text = String(value || "").trim();
      if (!text) return "";
      try {
        var url = new URL(text, window.location.href);
        var host = String(url.hostname || "").toLowerCase();
        var path = String(url.pathname || "").replace(/^\/+|\/+$/g, "");
        if (url.protocol !== "https:" || !REMOTE_SYNC_RENTRY_HOSTS.has(host) || !/^[A-Za-z0-9_-]{2,100}$/.test(path)) return "";
        return url.origin + "/" + path;
      } catch (error) {
        return "";
      }
    }

    function resolveRemoteSyncUrl(value) {
      var text = String(value || "").trim();
      if (!text) return "";
      var direct = normalizeRentryUrl(text);
      if (direct) return direct;
      try {
        var url = new URL(text, window.location.href);
        var nested = url.searchParams.get("sync") || "";
        return normalizeRentryUrl(nested);
      } catch (error) {
        return "";
      }
    }

    function randomRemoteEditCode() {
      if (!window.crypto || !window.crypto.getRandomValues) throw new Error("此瀏覽器沒有安全亂數功能，無法建立同步網址");
      var alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
      var values = new Uint32Array(32);
      window.crypto.getRandomValues(values);
      return Array.prototype.map.call(values, function (value) { return alphabet[value % alphabet.length]; }).join("");
    }

    function remoteRequest(url, options, label) {
      if (!window.fetch || !window.AbortController) return Promise.reject(new Error("此瀏覽器不支援跨裝置同步所需的網路功能"));
      var controller = new AbortController();
      var requestOptions = Object.assign({}, options || {});
      requestOptions.credentials = "omit";
      requestOptions.cache = "no-store";
      requestOptions.signal = controller.signal;
      var timer = window.setTimeout(function () { controller.abort(); }, REMOTE_SYNC_REQUEST_TIMEOUT_MS);
      return window.fetch(url, requestOptions).then(function (response) {
        return response.text().then(function (body) {
          if (!response.ok) {
            var retryAfter = response.headers && response.headers.get ? response.headers.get("Retry-After") : "";
            var suffix = retryAfter ? "；請約 " + retryAfter + " 秒後重試" : "";
            throw new Error(label + "失敗（HTTP " + response.status + "）" + suffix);
          }
          return body;
        });
      }).catch(function (error) {
        if (error && error.name === "AbortError") throw new Error(label + "逾時，請稍後重試");
        throw error;
      }).then(function (value) {
        window.clearTimeout(timer);
        return value;
      }, function (error) {
        window.clearTimeout(timer);
        throw error;
      });
    }

    function rentryApiRequest(rentryUrl, path, fields, label) {
      var origin = new URL(rentryUrl).origin;
      var form = new URLSearchParams();
      Object.keys(fields || {}).forEach(function (key) { form.set(key, String(fields[key])); });
      return remoteRequest(origin + "/api/" + path, { method: "POST", body: form }, label).then(function (raw) {
        var response;
        try { response = JSON.parse(raw); }
        catch (error) { throw new Error(label + "回傳格式無法辨識"); }
        var status = String(response.status || "200");
        if (status !== "200") {
          var retry = status === "429" ? "；請稍後再試" : "";
          throw new Error(label + "失敗（服務狀態 " + status + "）" + retry);
        }
        return response.content && typeof response.content === "object" ? response.content : response;
      });
    }

    function rentrySlug(rentryUrl) {
      var path = new URL(rentryUrl).pathname.replace(/^\/+|\/+$/g, "");
      return path.split("/").pop() || "";
    }

    function rentryCreate(rentryUrl, text, editCode, label) {
      var fields = { text: text };
      if (editCode) fields.edit_code = editCode;
      var requestLabel = label || "建立 Rentry 貼文";
      return rentryApiRequest(rentryUrl, "new", fields, requestLabel).then(function (response) {
        var origin = new URL(rentryUrl).origin;
        var createdUrl = normalizeRentryUrl(response.url || response.url_short || "");
        if (!createdUrl && response.url) {
          try { createdUrl = normalizeRentryUrl(new URL(response.url, origin).toString()); } catch (error) {}
        }
        if (!createdUrl) throw new Error(requestLabel + "沒有回傳有效網址");
        return { rentryUrl: createdUrl, editCode: String(response.edit_code || editCode).trim().slice(0, 100) };
      });
    }

    function rentryEdit(rentryUrl, editCode, text) {
      if (!editCode) return Promise.reject(new Error("找不到 Rentry 編輯碼，無法更新主索引"));
      return rentryApiRequest(rentryUrl, "edit/" + encodeURIComponent(rentrySlug(rentryUrl)), { edit_code: editCode, text: text }, "更新 Rentry 主索引");
    }

    function remotePasteCandidates(html) {
      var parsed = new DOMParser().parseFromString(String(html || ""), "text/html");
      var nodes = Array.prototype.slice.call(parsed.querySelectorAll("pre, code, article"));
      var values = [];
      function add(value) {
        var text = String(value || "").trim();
        if (text && values.indexOf(text) < 0) values.push(text);
      }
      nodes.forEach(function (node) { add(node.textContent); });
      if (parsed.body) add(parsed.body.textContent);
      return values;
    }

    function stripRemoteCodeFence(value) {
      var text = String(value || "").trim();
      var lines = text.split(/\r?\n/);
      if (lines.length >= 2 && /^\s*```/.test(lines[0]) && /^\s*```\s*$/.test(lines[lines.length - 1])) {
        lines = lines.slice(1, -1);
      }
      return lines.join("\n").trim();
    }

    function normalizeRemoteVersionEntry(value) {
      if (!value || typeof value !== "object" || !Array.isArray(value.chunks) || !value.chunks.length || value.chunks.length > REMOTE_SYNC_MAX_CHUNKS) return null;
      var chunks = value.chunks.map(normalizeRentryUrl);
      if (chunks.some(function (url) { return !url; })) return null;
      var sha256 = String(value.sha256 || "").toLowerCase();
      if (!/^[0-9a-f]{64}$/.test(sha256)) return null;
      var chunkCount = Number(value.chunkCount || chunks.length);
      if (!Number.isInteger(chunkCount) || chunkCount !== chunks.length) return null;
      var compressedChars = Number(value.compressedChars || 0);
      if (!Number.isInteger(compressedChars) || compressedChars <= 0 || compressedChars > REMOTE_SYNC_MAX_ENCODED_CHARS) return null;
      return {
        stateUpdatedAt: String(value.stateUpdatedAt || value.updatedAt || ""),
        publishedAt: String(value.publishedAt || ""),
        chunks: chunks,
        chunkCount: chunkCount,
        compressedChars: compressedChars,
        sha256: sha256
      };
    }

    function normalizeRemoteManifest(value) {
      if (!value || typeof value !== "object" || value.format !== REMOTE_SYNC_FORMAT || Number(value.version) !== REMOTE_SYNC_VERSION || value.stateFormat !== STATE_EXPORT_FORMAT || Number(value.stateVersion) !== REMOTE_SYNC_STATE_VERSION || value.compression !== "gzip" || value.encoding !== "base64") {
        throw new Error("Rentry 主索引不是本入口的同步資料");
      }
      var current = normalizeRemoteVersionEntry(value);
      var editCode = String(value.editCode || "").trim();
      if (!current || !editCode || editCode.length > 100) throw new Error("Rentry 主索引缺少有效的分片或編輯碼");
      var history = (Array.isArray(value.history) ? value.history : []).map(normalizeRemoteVersionEntry).filter(Boolean).slice(0, REMOTE_SYNC_HISTORY_LIMIT);
      return {
        format: REMOTE_SYNC_FORMAT,
        version: REMOTE_SYNC_VERSION,
        stateFormat: STATE_EXPORT_FORMAT,
        stateVersion: REMOTE_SYNC_STATE_VERSION,
        compression: "gzip",
        encoding: "base64",
        stateUpdatedAt: current.stateUpdatedAt,
        publishedAt: current.publishedAt,
        chunks: current.chunks,
        chunkCount: current.chunkCount,
        compressedChars: current.compressedChars,
        sha256: current.sha256,
        editCode: editCode,
        history: history
      };
    }

    function parseRemoteManifestHtml(html) {
      var candidates = remotePasteCandidates(html);
      for (var index = 0; index < candidates.length; index += 1) {
        try { return normalizeRemoteManifest(JSON.parse(stripRemoteCodeFence(candidates[index]))); }
        catch (error) {}
      }
      throw new Error("無法從 Rentry 主索引讀取同步設定");
    }

    function fetchRemoteManifest(rentryUrl) {
      return remoteRequest(rentryUrl, {}, "讀取 Rentry 主索引").then(parseRemoteManifestHtml);
    }

    function bytesToBase64(bytes) {
      var binary = "";
      var chunkSize = 0x8000;
      for (var offset = 0; offset < bytes.length; offset += chunkSize) {
        binary += String.fromCharCode.apply(null, Array.prototype.slice.call(bytes, offset, Math.min(bytes.length, offset + chunkSize)));
      }
      return window.btoa(binary);
    }

    function base64ToBytes(value) {
      var binary;
      try { binary = window.atob(String(value || "").replace(/\s+/g, "")); }
      catch (error) { throw new Error("同步資料的 Base64 格式錯誤"); }
      var bytes = new Uint8Array(binary.length);
      for (var index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
      return bytes;
    }

    function gzipTextToBase64(text) {
      if (!window.TextEncoder || !window.CompressionStream || !window.Response || !window.Blob) return Promise.reject(new Error("此瀏覽器不支援 GZIP 壓縮同步"));
      var bytes = new TextEncoder().encode(String(text || ""));
      var stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("gzip"));
      return new Response(stream).arrayBuffer().then(function (buffer) { return bytesToBase64(new Uint8Array(buffer)); });
    }

    function gunzipBase64ToText(value) {
      if (!window.DecompressionStream || !window.Response || !window.Blob) return Promise.reject(new Error("此瀏覽器不支援 GZIP 解壓縮同步"));
      var bytes = base64ToBytes(value);
      var stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
      return new Response(stream).text();
    }

    function sha256Hex(value) {
      if (!window.crypto || !window.crypto.subtle || !window.TextEncoder) return Promise.reject(new Error("此瀏覽器不支援同步資料校驗"));
      return window.crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(value || ""))).then(function (buffer) {
        return Array.prototype.map.call(new Uint8Array(buffer), function (byte) { return byte.toString(16).padStart(2, "0"); }).join("");
      });
    }

    function extractRemoteChunk(html) {
      var candidates = remotePasteCandidates(html);
      var best = "";
      candidates.forEach(function (candidate) {
        var text = stripRemoteCodeFence(candidate);
        if (!/^[A-Za-z0-9+/=_\r\n]+$/.test(text)) return;
        var compact = text.replace(/\s+/g, "");
        if (compact.length > best.length) best = compact;
      });
      if (!best) throw new Error("無法從 Rentry 分片讀取 Base64 內容");
      return best;
    }

    function createRentryChunk(content) {
      var text = "```text\n" + String(content || "") + "\n```";
      return rentryCreate("https://rentry.co/new", text, "", "建立 Rentry 分片").then(function (result) {
        return result.rentryUrl;
      });
    }

    function waitForRemoteSyncRateLimit() {
      return new Promise(function (resolve) {
        window.setTimeout(resolve, REMOTE_SYNC_RENTRY_CREATE_DELAY_MS);
      });
    }

    function remoteVersionRecord(manifest) {
      return {
        stateUpdatedAt: manifest.stateUpdatedAt,
        publishedAt: manifest.publishedAt,
        chunks: manifest.chunks.slice(),
        chunkCount: manifest.chunkCount,
        compressedChars: manifest.compressedChars,
        sha256: manifest.sha256
      };
    }

    function remoteVersionKey(entry) {
      return entry.sha256 + "|" + entry.chunks.join("|");
    }

    function uniqueRemoteHistory(entries) {
      var seen = new Set();
      return entries.filter(function (entry) {
        var key = remoteVersionKey(entry);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      }).slice(0, REMOTE_SYNC_HISTORY_LIMIT);
    }

    function buildRemoteManifest(payload, encoded, sha256, chunks, editCode, history, stateUpdatedAt) {
      return {
        format: REMOTE_SYNC_FORMAT,
        version: REMOTE_SYNC_VERSION,
        stateFormat: STATE_EXPORT_FORMAT,
        stateVersion: REMOTE_SYNC_STATE_VERSION,
        compression: "gzip",
        encoding: "base64",
        stateUpdatedAt: String(stateUpdatedAt || payload.exportedAt || new Date().toISOString()),
        publishedAt: new Date().toISOString(),
        chunks: chunks.slice(),
        chunkCount: chunks.length,
        compressedChars: encoded.length,
        sha256: sha256,
        editCode: String(editCode || ""),
        history: uniqueRemoteHistory(history || [])
      };
    }

    function buildRemoteManifestFromVersion(version, editCode, history) {
      return {
        format: REMOTE_SYNC_FORMAT,
        version: REMOTE_SYNC_VERSION,
        stateFormat: STATE_EXPORT_FORMAT,
        stateVersion: REMOTE_SYNC_STATE_VERSION,
        compression: "gzip",
        encoding: "base64",
        stateUpdatedAt: version.stateUpdatedAt,
        publishedAt: new Date().toISOString(),
        chunks: version.chunks.slice(),
        chunkCount: version.chunkCount,
        compressedChars: version.compressedChars,
        sha256: version.sha256,
        editCode: String(editCode || ""),
        history: uniqueRemoteHistory(history || [])
      };
    }

    function remoteManifestMarkdown(manifest) {
      var markdown = "```json\n" + JSON.stringify(manifest, null, 2) + "\n```";
      if (markdown.length > REMOTE_SYNC_RENTRY_MAX_CHARS) throw new Error("同步歷史太多，主索引超過 Rentry 文字上限");
      return markdown;
    }

    async function loadRemotePayload(version) {
      var chunks = [];
      var encodedLength = 0;
      for (var index = 0; index < version.chunks.length; index += 1) {
        setRemoteSyncStatus("讀取分片 " + formatNumber(index + 1) + " / " + formatNumber(version.chunks.length) + "…");
        var html = await remoteRequest(version.chunks[index], {}, "讀取 Rentry 分片");
        var chunk = extractRemoteChunk(html);
        encodedLength += chunk.length;
        if (chunk.length > REMOTE_SYNC_RENTRY_MAX_CHARS || encodedLength > REMOTE_SYNC_MAX_ENCODED_CHARS) throw new Error("同步分片大小超過安全上限");
        chunks.push(chunk);
      }
      var encoded = chunks.join("");
      if (encoded.length !== version.compressedChars) throw new Error("同步分片長度不一致，可能有資料遺失");
      var actualHash = await sha256Hex(encoded);
      if (actualHash !== version.sha256) throw new Error("同步資料校驗失敗，沒有套用不完整資料");
      var json = await gunzipBase64ToText(encoded);
      return { json: json, imported: parseStateImport(json) };
    }

    async function loadRemotePayloadWithHistory(manifest) {
      var versions = [{ version: manifest, historyIndex: -1 }].concat(manifest.history.map(function (entry, index) {
        return { version: entry, historyIndex: index };
      }));
      var lastError = null;
      for (var index = 0; index < versions.length; index += 1) {
        var candidate = versions[index];
        if (candidate.historyIndex >= 0) {
          setRemoteSyncStatus("目前版本無法驗證，嘗試第 " + formatNumber(candidate.historyIndex + 1) + " 個歷史版本…");
        }
        try {
          var loaded = await loadRemotePayload(candidate.version);
          return { version: candidate.version, historyIndex: candidate.historyIndex, loaded: loaded };
        } catch (error) {
          lastError = error;
        }
      }
      throw lastError || new Error("沒有可用的同步版本");
    }

    function remoteSyncInputUrl() {
      var value = String(el.settingsRemoteSyncUrl.value || "").trim();
      if (!value) return "";
      var url = resolveRemoteSyncUrl(value);
      if (!url) throw new Error("請貼上有效的 Rentry 同步網址或跨裝置入口網址");
      return url;
    }

    function renderRemoteSyncFields() {
      if (!el || !el.settingsRemoteSyncUrl) return;
      el.settingsRemoteSyncUrl.value = remoteSyncConfig.rentryUrl;
      el.settingsRemoteShareUrl.value = remoteSyncConfig.rentryUrl ? buildRemoteSyncLaunchUrl(remoteSyncConfig.rentryUrl) : "";
      el.settingsRemoteShareUrl.hidden = false;
      renderRemoteSyncHistory();
      updateRemoteSyncControls();
    }

    async function publishRemoteSync() {
      if (remoteSyncBusy) return;
      remoteSyncBusy = true;
      updateRemoteSyncControls();
      try {
        var rentryUrl = remoteSyncInputUrl();
        var existingManifest = null;
        var editCode = "";
        if (rentryUrl) {
          setRemoteSyncStatus("讀取目前同步版本…");
          existingManifest = await fetchRemoteManifest(rentryUrl);
          editCode = existingManifest.editCode;
        } else {
          editCode = randomRemoteEditCode();
        }
        setRemoteSyncStatus("壓縮同步資料…");
        var payload = exportStatePayload();
        var serialized = JSON.stringify(payload);
        var encoded = await gzipTextToBase64(serialized);
        if (!encoded || encoded.length > REMOTE_SYNC_MAX_ENCODED_CHARS) throw new Error("壓縮後同步資料超過安全上限");
        var sha256 = await sha256Hex(encoded);
        var chunks = [];
        var chunkCount = Math.ceil(encoded.length / REMOTE_SYNC_CHUNK_CHARS);
        for (var index = 0; index < chunkCount; index += 1) {
          if (index > 0) await waitForRemoteSyncRateLimit();
          setRemoteSyncStatus("建立 Rentry 分片 " + formatNumber(index + 1) + " / " + formatNumber(chunkCount) + "…（每片間隔約 6.5 秒）");
          chunks.push(await createRentryChunk(encoded.slice(index * REMOTE_SYNC_CHUNK_CHARS, (index + 1) * REMOTE_SYNC_CHUNK_CHARS)));
        }
        var history = existingManifest ? [remoteVersionRecord(existingManifest)].concat(existingManifest.history) : [];
        var manifest = buildRemoteManifest(payload, encoded, sha256, chunks, editCode, history);
        var markdown = remoteManifestMarkdown(manifest);
        if (rentryUrl) {
          setRemoteSyncStatus("更新 Rentry 主索引…");
          await rentryEdit(rentryUrl, editCode, markdown);
        } else {
          setRemoteSyncStatus("建立 Rentry 主索引…");
          var created = await rentryCreate("https://rentry.co/new", markdown, editCode, "建立 Rentry 主索引");
          rentryUrl = created.rentryUrl;
          if (created.editCode && created.editCode !== editCode) {
            editCode = created.editCode;
            manifest.editCode = editCode;
            markdown = remoteManifestMarkdown(manifest);
            await rentryEdit(rentryUrl, editCode, markdown);
          }
        }
        remoteSyncConfig = { rentryUrl: rentryUrl, editCode: editCode };
        remoteSyncManifest = normalizeRemoteManifest(manifest);
        saveRemoteSyncConfig();
        renderRemoteSyncFields();
        setRemoteSyncStatus("同步完成；已保存 " + formatNumber(chunks.length) + " 個分片，歷史版本 " + formatNumber(remoteSyncManifest.history.length) + " 個");
        showPortalToast("跨裝置同步已更新");
      } catch (error) {
        setRemoteSyncStatus(String(error && error.message ? error.message : "同步失敗；舊主索引未變更"), true);
      } finally {
        remoteSyncBusy = false;
        updateRemoteSyncControls();
        renderRemoteSyncHistory();
      }
    }

    async function loadRemoteSync(value, automatic) {
      if (remoteSyncBusy) return;
      remoteSyncBusy = true;
      updateRemoteSyncControls();
      try {
        var rentryUrl = resolveRemoteSyncUrl(value || el.settingsRemoteSyncUrl.value);
        if (!rentryUrl) throw new Error("請貼上有效的 Rentry 同步網址或跨裝置入口網址");
        setRemoteSyncStatus("讀取 Rentry 主索引…");
        var manifest = await fetchRemoteManifest(rentryUrl);
        remoteSyncConfig = { rentryUrl: rentryUrl, editCode: manifest.editCode };
        await saveRemoteSyncConfig();
        var selected = await loadRemotePayloadWithHistory(manifest);
        applyImportedPortalState(selected.loaded.imported, true);
        remoteSyncManifest = manifest;
        renderRemoteSyncFields();
        if (selected.historyIndex >= 0) {
          setRemoteSyncStatus("目前版本讀取失敗，已改用第 " + formatNumber(selected.historyIndex + 1) + " 個歷史版本；本機資料已同步，Rentry 主索引未修改");
          showPortalToast("目前版本有問題，已改用較早同步版本");
        } else {
          var importedLists = selected.loaded.imported.savedRivers.filter(function (river) { return river.kind === "list"; }).length;
          var importedSearches = selected.loaded.imported.savedRivers.filter(function (river) { return river.kind === "search"; }).length;
          setRemoteSyncStatus("已讀取同步資料；清單 " + formatNumber(importedLists) + " 個、搜尋河道 " + formatNumber(importedSearches) + " 條");
          if (automatic) showPortalToast("已從瀏覽器記住的同步網址載入資料");
          else showPortalToast("同步資料讀取完成");
        }
      } catch (error) {
        var message = String(error && error.message ? error.message : "讀取同步資料失敗");
        setRemoteSyncStatus(message + "；已保留本機資料，本次不套用同步", true);
        if (automatic) showPortalToast("同步失敗，已保留本機資料");
      } finally {
        remoteSyncBusy = false;
        updateRemoteSyncControls();
        renderRemoteSyncHistory();
      }
    }

    async function rollbackRemoteSync() {
      if (remoteSyncBusy || !remoteSyncManifest || !remoteSyncManifest.history.length) return;
      var selectedIndex = Number(el.settingsRemoteHistory.value);
      if (!Number.isInteger(selectedIndex) || selectedIndex < 0 || selectedIndex >= remoteSyncManifest.history.length) return;
      remoteSyncBusy = true;
      updateRemoteSyncControls();
      try {
        var selected = remoteSyncManifest.history[selectedIndex];
        setRemoteSyncStatus("驗證要回復的歷史版本…");
        var loaded = await loadRemotePayload(selected);
        var history = uniqueRemoteHistory([remoteVersionRecord(remoteSyncManifest)].concat(remoteSyncManifest.history));
        var selectedKey = remoteVersionKey(selected);
        history = history.filter(function (entry) { return remoteVersionKey(entry) !== selectedKey; });
        var manifest = buildRemoteManifestFromVersion(selected, remoteSyncConfig.editCode, history);
        var markdown = remoteManifestMarkdown(manifest);
        setRemoteSyncStatus("回復 Rentry 主索引…");
        await rentryEdit(remoteSyncConfig.rentryUrl, remoteSyncConfig.editCode, markdown);
        applyImportedPortalState(loaded.imported, true);
        remoteSyncManifest = normalizeRemoteManifest(manifest);
        saveRemoteSyncConfig();
        renderRemoteSyncFields();
        setRemoteSyncStatus("已回復歷史版本；目前歷史版本 " + formatNumber(remoteSyncManifest.history.length) + " 個");
        showPortalToast("同步資料已回復");
      } catch (error) {
        setRemoteSyncStatus(String(error && error.message ? error.message : "回復失敗；目前同步資料未變更"), true);
      } finally {
        remoteSyncBusy = false;
        updateRemoteSyncControls();
        renderRemoteSyncHistory();
      }
    }

    function copyRemoteSyncUrl() {
      var value = String(el.settingsRemoteShareUrl.value || "").trim();
      if (!value) return;
      function copied() {
        setRemoteSyncStatus("已複製跨裝置入口網址；請妥善保管，網址包含編輯權限");
        showPortalToast("已複製跨裝置入口網址");
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(value).then(copied).catch(function () { setRemoteSyncStatus("瀏覽器拒絕剪貼簿，請手動複製入口網址", true); });
        return;
      }
      var input = document.createElement("textarea");
      input.value = value;
      input.style.position = "fixed";
      input.style.opacity = "0";
      document.body.appendChild(input);
      input.select();
      var copiedByFallback = false;
      try { copiedByFallback = document.execCommand("copy"); } catch (error) {}
      input.remove();
      if (copiedByFallback) copied(); else setRemoteSyncStatus("請手動複製入口網址", true);
    }

    function maybeAutoLoadRemoteSync() {
      if (remoteSyncAutoLoadStarted) return;
      var params = new URLSearchParams(window.location.search);
      var rentryUrl = resolveRemoteSyncUrl(params.get("sync") || "") || remoteSyncConfig.rentryUrl;
      if (!rentryUrl) return;
      remoteSyncAutoLoadStarted = true;
      el.settingsRemoteSyncUrl.value = rentryUrl;
      setRemoteSyncStatus("正在自動同步…");
      window.setTimeout(function () { loadRemoteSync(rentryUrl, true); }, 0);
    }

    function exportVisibleGameList() {
      try {
        var current = activeRiver();
        var visibleGames;
        if (current) {
          visibleGames = lastResults.slice(0, Math.min(riverVisibleCount, lastResults.length));
        } else {
          visibleGames = lastResults.slice(0, riverVisibleCount);
        }
        var lines = [];
        visibleGames.forEach(function (game) {
          lines.push(String(game.name || ""));
          lines.push("https://store.steampowered.com/app/" + encodeURIComponent(game.appid) + "/");
          lines.push("");
          lines.push("");
        });
        var blob = new Blob([lines.join("\n")], { type: "text/plain;charset=utf-8" });
        var url = URL.createObjectURL(blob);
        var link = document.createElement("a");
        link.href = url;
        var now = new Date();
        var stamp = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(function (value) { return String(value).padStart(2, "0"); }).join("") + "_" + [now.getHours(), now.getMinutes()].map(function (value) { return String(value).padStart(2, "0"); }).join("");
        link.download = "steam_games_" + stamp + ".txt";
        link.style.display = "none";
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(function () { URL.revokeObjectURL(url); }, 0);
        setBackupStatus("已匯出 " + formatNumber(visibleGames.length) + " 款原名與 Steam 網址");
      } catch (error) {
        setBackupStatus("匯出遊戲清單失敗，請確認瀏覽器允許下載檔案", true);
      }
    }

    function normalizeImportedIds(values) {
      var seen = new Set();
      return (Array.isArray(values) ? values : []).map(String).filter(function (id) {
        if (!/^\d+$/.test(id) || seen.has(id)) return false;
        seen.add(id);
        return true;
      });
    }

    function parseStateImport(rawText) {
      var payload;
      try { payload = JSON.parse(String(rawText || "")); }
      catch (error) { throw new Error("檔案不是有效的 JSON"); }
      if (!payload || payload.format !== STATE_EXPORT_FORMAT || Number(payload.version) !== STATE_EXPORT_VERSION || payload.source !== STATE_EXPORT_SOURCE || !payload.state || typeof payload.state !== "object" || !Array.isArray(payload.state.savedRivers)) {
        throw new Error("不是本入口匯出的同步資料");
      }
      return {
        readGames: normalizeImportedIds(payload.state.readGames),
        savedRivers: payload.state.savedRivers.map(function (river) { return normalizeRiver(river); }).filter(function (river) { return river && (river.kind === "list" || river.kind === "search"); }),
        riversCollapsed: typeof payload.state.riversCollapsed === "boolean" ? payload.state.riversCollapsed : riversCollapsed,
        riverReadMode: normalizeRiverReadMode(payload.state.riverReadMode),
        settings: normalizePortalSettings(payload.state.settings)
      };
    }

    function mergeRiverState(localRiver, importedRiver) {
      var newer = Number(importedRiver.updatedAt || 0) >= Number(localRiver.updatedAt || 0) ? importedRiver : localRiver;
      var merged = Object.assign({}, newer);
      return normalizeRiver(merged);
    }

    function mergeImportedRivers(importedRivers) {
      var byId = new Map();
      rivers.forEach(function (river) { byId.set(river.id, river); });
      importedRivers.forEach(function (importedRiver) {
        var localRiver = byId.get(importedRiver.id);
        byId.set(importedRiver.id, localRiver ? mergeRiverState(localRiver, importedRiver) : importedRiver);
      });
      return Array.from(byId.values()).map(function (river) { return normalizeRiver(river); }).filter(Boolean).sort(riverOrder);
    }

    function applyImportedPortalState(imported, replaceLocal) {
      var importedRivers = imported.savedRivers.slice();
      if (replaceLocal) {
        rivers = importedRivers.map(function (river) { return normalizeRiver(river); }).filter(Boolean);
        ensureSystemLists();
        favorites = new Set((listById("favorites") ? listById("favorites").ids : []).map(String));
        readGames = new Set(imported.readGames);
      } else {
        var mergedReadGames = new Set(Array.from(readGames));
        imported.readGames.forEach(function (id) { mergedReadGames.add(id); });
        rivers = mergeImportedRivers(importedRivers);
        ensureSystemLists();
        favorites = new Set((listById("favorites") ? listById("favorites").ids : []).map(String));
        readGames = mergedReadGames;
      }
      readGamesVersion += 1;
      invalidateFixedReadIds();
      pendingRiverSourceIds = null;
      riversCollapsed = imported.riversCollapsed;
      riverReadMode = imported.riverReadMode;
      portalSettings = imported.settings;
      refreshSettingsCaches();
      displayTraditionalNames = portalSettings.displayTraditionalNames;
      pageSpoilersHidden = portalSettings.hideNegative;
      syncFavoriteRiver();
      saveReadGames();
      saveRiversCollapsed();
      saveRiverReadMode();
      savePortalSettings();
      reconcileDynamicRivers();
      topicCounts = countTopicValues();
      saveRivers();
      nextExplorePrefetch = null;
      safeStorageSet(NEXT_EXPLORE_PREFETCH_KEY, "");
      state = readUrlState();
      initializePortalRivers(state.riverId === "explore" ? state.detailId : "", false);
      render();
      return imported;
    }

    function previewPortalState(rawText) {
      try {
        portalImportPreview = parseStateImport(rawText);
        var listCount = portalImportPreview.savedRivers.filter(function (river) { return river.kind === "list"; }).length;
        var searchCount = portalImportPreview.savedRivers.filter(function (river) { return river.kind === "search"; }).length;
        el.settingsStateImportPreview.textContent = "將合併保存資料：" + formatNumber(listCount) + " 個清單、" + formatNumber(searchCount) + " 條搜尋河道、" + formatNumber(portalImportPreview.readGames.length) + " 筆閱讀紀錄。探索河道與預取快取不會被匯入。";
        el.settingsApplyStateImport.disabled = false;
        setBackupStatus("備份預覽完成，按「確認合併」才會修改本機資料");
      } catch (error) {
        portalImportPreview = null;
        el.settingsStateImportPreview.textContent = String(error.message || "匯入失敗");
        el.settingsApplyStateImport.disabled = true;
        setBackupStatus(String(error.message || "匯入失敗"), true);
      }
    }

    function applyPortalStatePreview() {
      if (!portalImportPreview) return;
      var imported = portalImportPreview;
      applyImportedPortalState(imported, false);
      el.settingsStateImportText.value = "";
      el.settingsApplyStateImport.disabled = true;
      portalImportPreview = null;
      setBackupStatus("已確認合併：保存資料已寫入本機；探索河道會重新建立");
    }

    function bindImportSource(dropZone, fileInput, textArea, preview, onError) {
      if (!dropZone || !fileInput) return;
      function loadFile(file) {
        if (!file) return;
        readImportFile(file, function (text) {
          if (textArea) textArea.value = text;
          preview(text);
        }, onError);
      }
      fileInput.addEventListener("change", function () {
        loadFile(fileInput.files && fileInput.files[0]);
        fileInput.value = "";
      });
      ["dragenter", "dragover"].forEach(function (eventName) {
        dropZone.addEventListener(eventName, function (event) {
          event.preventDefault();
          dropZone.classList.add("drag-over");
        });
      });
      ["dragleave", "drop"].forEach(function (eventName) {
        dropZone.addEventListener(eventName, function (event) {
          event.preventDefault();
          dropZone.classList.remove("drag-over");
        });
      });
      dropZone.addEventListener("drop", function (event) {
        loadFile(event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0]);
      });
      dropZone.addEventListener("keydown", function (event) {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        fileInput.click();
      });
    }

    function displayName(game) {
      if (displayTraditionalNames && game.translated_name && normalizeText(game.translated_name) !== normalizeText(game.name)) return game.translated_name;
      return game.name;
    }

    function liveSaleInfo(game) {
      var record = saleChecks[game.appid] || null;
      var now = Math.floor(Date.now() / 1000);
      var saleEnd = record ? toEpochSeconds(record.saleEnd) : null;
      var expired = !!(record && record.status === "sale" && saleEnd !== null && saleEnd <= now);
      return {
        record: record,
        saleEnd: saleEnd,
        status: record ? (expired ? "expired" : record.status) : "unseen",
        isSale: !!(record && record.status === "sale" && !expired),
        discountPercent: record && !expired ? Number(record.discountPercent || 0) : 0
      };
    }

    function basePrice(game) {
      return game.is_free ? "免費" : (game.price_original || game.price_label || "無報價");
    }

    function loadRivers() {
      return safeStorageGet("steam_portal_saved_rivers_v2").then(function (raw) {
        if (!raw) return [];
        try {
          var values = JSON.parse(raw);
          if (!Array.isArray(values)) return [];
          return values.map(normalizeRiver).filter(function (river) { return !!river && (river.kind === "list" || river.kind === "search"); });
        } catch (error) { return []; }
      });
    }

    function normalizeNextExplorePrefetch(value) {
      if (!value || typeof value !== "object" || Number(value.version) !== 1) return null;
      var ids = [];
      var seen = new Set();
      (Array.isArray(value.ids) ? value.ids : []).forEach(function (item) {
        var id = String(item || "");
        if (!/^\d+$/.test(id) || seen.has(id) || ids.length >= NEXT_EXPLORE_PREFETCH_SIZE) return;
        seen.add(id);
        ids.push(id);
      });
      if (!ids.length) return null;
      return {
        version: 1,
        buildId: String(value.buildId || ""),
        key: String(value.key || ""),
        ids: ids,
        items: Array.isArray(value.items) ? value.items.slice(0, NEXT_EXPLORE_PREFETCH_SIZE) : [],
        createdAt: Number(value.createdAt || 0)
      };
    }

    function loadNextExplorePrefetch() {
      return safeStorageGet(NEXT_EXPLORE_PREFETCH_KEY).then(function (raw) {
        if (!raw) return null;
        try { return normalizeNextExplorePrefetch(JSON.parse(raw)); }
        catch (error) { return null; }
      });
    }

    function nextExplorePrefetchKey() {
      var readIds = Array.from(readGames).map(String).sort();
      var recommended = listRivers().filter(function (river) { return !!river.recommended; }).map(function (river) {
        return [river.id, river.updatedAt, river.ids.length].join(":");
      }).sort();
      return simpleHash(JSON.stringify({
        buildId: portalBuildId(),
        exploreSort: portalSettings.exploreSort,
        exploreDefaults: portalSettings.exploreDefaults,
        tagBlacklist: portalSettings.tagBlacklist,
        adultEnabled: portalSettings.adultEnabled,
        readIds: readIds,
        recommended: recommended
      }));
    }

    function nextRiverPreviewItem(game) {
      return {
        appid: game.appid,
        cluster_id: game.clusterId,
        name: game.name,
        translated_name: game.translated_name,
        subtitle: game.subtitle,
        summary: game.summary,
        core_point_labels: game.corePointLabels.slice(),
        tags: game.tags.slice(),
        genres: game.genres.slice(),
        categories: game.categories.slice(),
        release_date: game.release_date,
        release_year: game.releaseYear,
        is_free: game.is_free,
        has_demo: game.hasDemo,
        price_label: game.price_label,
        price_value: game.priceValue,
        price_original: game.price_original,
        price_current: game.price_current,
        historical_low: game.historicalLow,
        developers: game.developers.slice(),
        publishers: game.publishers.slice(),
        authors: game.authors.slice(),
        review: game.review,
        chinese_languages: game.languages.slice(),
        header_image: game.header_image,
        updated_ns: game.updatedNs
      };
    }

    function scheduleNextExplorePrefetch() {
      if (nextExplorePrefetchTimer) window.clearTimeout(nextExplorePrefetchTimer);
      nextExplorePrefetchTimer = window.setTimeout(function () {
        nextExplorePrefetchTimer = 0;
        var filters = normalizeExploreDefaults(portalSettings.exploreDefaults);
        var context = buildFilterContext(filters);
        var eligibleIds = games.filter(function (game) { return gameMatchesFilters(game, filters, context); }).map(function (game) { return game.appid; });
        var mode = normalizeExploreSort(portalSettings.exploreSort);
        var heat = mode === "tag_weighted" ? exploreTagHeat() : null;
        var clusterIds = mode === "cluster" ? exploreClusterIds() : null;
        var ids = buildExploreBucketOrder(eligibleIds, mode, heat, clusterIds).slice(0, NEXT_EXPLORE_PREFETCH_SIZE);
        if (!ids.length) return;
        var record = {
          version: 1,
          buildId: portalBuildId(),
          key: nextExplorePrefetchKey(),
          ids: ids,
          items: ids.map(function (id) { return nextRiverPreviewItem(gameMap[id]); }),
          createdAt: Date.now()
        };
        nextExplorePrefetch = record;
        safeStorageSet(NEXT_EXPLORE_PREFETCH_KEY, JSON.stringify(record));
      }, 0);
    }

    function restoreNextExplorePrefetch() {
      if (!nextExplorePrefetch || nextExplorePrefetch.buildId !== portalBuildId() || nextExplorePrefetch.key !== nextExplorePrefetchKey()) return null;
      var cachedIds = nextExplorePrefetch.ids.filter(function (id) {
        return !!gameMap[id] && gameAllowedBySettings(gameMap[id]);
      });
      nextExplorePrefetch = null;
      safeStorageSet(NEXT_EXPLORE_PREFETCH_KEY, "");
      return cachedIds.length ? { ids: cachedIds } : null;
    }

    function loadRiversCollapsed() {
      return safeStorageGet(RIVERS_COLLAPSED_KEY).then(function (value) {
        return value !== "0";
      });
    }

    function saveRiversCollapsed() {
      safeStorageSet(RIVERS_COLLAPSED_KEY, riversCollapsed ? "1" : "0");
      updateStorageNote();
    }

    function normalizeRiver(river) {
      if (!river || !river.id || String(river.id) === "explore" || String(river.id) === "default") return null;
      var ids = [];
      var seenIds = new Set();
      (Array.isArray(river.ids) ? river.ids : []).forEach(function (value) {
        var id = String(value || "");
        if (!id || seenIds.has(id) || !gameMap[id]) return;
        seenIds.add(id);
        ids.push(id);
      });
      var position = Number.isInteger(river.position) && river.position >= 0 && river.position < ids.length ? river.position : null;
      var riverId = String(river.id);
      var systemDefaults = systemListDefaults(riverId);
      var config = river.config && typeof river.config === "object" ? river.config : {};
      var listLike = river.kind !== "search" || !!systemDefaults;
      var incomingTitle = String(river.title || "").trim();
      var defaultTitle = systemDefaults ? systemDefaults.title : listLike ? "新清單" : "搜尋河道";
      var createdAt = Number(river.createdAt || 0);
      var updatedAt = Number(river.updatedAt || river.createdAt || 0);
      var result = {
        id: riverId,
        title: String(systemDefaults ? systemDefaults.title : incomingTitle || defaultTitle),
        kind: listLike ? "list" : "search",
        ids: ids,
        position: position,
        createdAt: createdAt,
        updatedAt: updatedAt
      };
      if (listLike) {
        result.color = normalizeListColor(config.color || (systemDefaults && systemDefaults.color) || "blue");
        result.markRead = typeof config.markRead === "boolean" ? config.markRead : listDefaultRead(riverId);
        result.recommended = typeof config.recommended === "boolean" ? config.recommended : listDefaultRecommended(riverId);
        result.listType = systemDefaults ? riverId : "custom";
        result.listSort = normalizeListSort(config.sort);
        result.filters = normalizeRiverFilters({ sort: "river" });
        result.config = {
          listType: result.listType,
          color: result.color,
          markRead: result.markRead,
          recommended: result.recommended,
          sort: result.listSort
        };
      } else {
        var searchConfig = config.filters && typeof config.filters === "object" ? config.filters : {};
        var source = ["query", "tag", "author", "similar"].indexOf(String(config.source || "")) >= 0 ? String(config.source) : "query";
        result.filters = normalizeRiverFilters(searchConfig);
        result.config = {
          source: source,
          filters: result.filters,
          sourceAppId: String(config.sourceAppId || "")
        };
      }
      return result;
    }

    function normalizeRiverFilters(filters) {
      var topicValues = [];
      if (Array.isArray(filters.topics)) topicValues = topicValues.concat(filters.topics);
      if (Array.isArray(filters.genres)) topicValues = topicValues.concat(filters.genres);
      if (Array.isArray(filters.tags)) topicValues = topicValues.concat(filters.tags);
      var price = String(filters.price || "all");
      var saleOnly = !!filters.saleOnly || price === "sale";
      if (price === "sale") price = "all";
      var pricePair = normalizePricePair(filters.minPrice, filters.maxPrice);
      var discountPair = normalizeDiscountPair(filters.minDiscount, filters.maxDiscount);
      return {
        q: String(filters.q || ""),
        topics: uniqueTopicValues(topicValues),
        topicMode: normalizeTopicMode(filters.topicMode),
        authors: Array.isArray(filters.authors) ? filters.authors.map(String) : [],
        price: price,
        minPrice: pricePair.minPrice,
        maxPrice: pricePair.maxPrice,
        saleOnly: saleOnly,
        minDiscount: discountPair.minDiscount,
        maxDiscount: discountPair.maxDiscount,
        rating: normalizeRatingValue(filters.rating),
        minYear: String(filters.minYear || ""),
        maxYear: String(filters.maxYear || ""),
        language: String(filters.language || "all"),
        favoritesOnly: !!filters.favoritesOnly,
        demoOnly: !!filters.demoOnly,
        sort: normalizeSort(filters.sort, "relevance")
      };
    }

    function serializeSavedRiver(river) {
      if (!river || (river.kind !== "list" && river.kind !== "search") || !river.id || river.id === "explore" || river.id === "default") return null;
      var normalized = normalizeRiver(river);
      if (!normalized) return null;
      var result = {
        id: normalized.id,
        kind: normalized.kind,
        title: normalized.title,
        ids: normalized.ids.slice(),
        position: normalized.position,
        createdAt: normalized.createdAt,
        updatedAt: normalized.updatedAt,
        config: Object.assign({}, normalized.config)
      };
      if (normalized.kind === "search") result.config.filters = normalizeRiverFilters(normalized.config.filters);
      return result;
    }

    function saveRivers() {
      riverViewCache = { key: "", ids: null };
      var serialized = rivers.map(serializeSavedRiver).filter(Boolean);
      safeStorageSet("steam_portal_saved_rivers_v2", JSON.stringify(serialized));
      updateStorageNote();
    }

    function invalidateFixedReadIds() {
      fixedReadIdsCache = null;
      readGamesVersion += 1;
    }

    function fixedReadIds() {
      if (fixedReadIdsCache) return fixedReadIdsCache;
      fixedReadIdsCache = new Set();
      listRivers().forEach(function (river) {
        if (!river.markRead) return;
        river.ids.forEach(function (id) { fixedReadIdsCache.add(String(id)); });
      });
      return fixedReadIdsCache;
    }

    function isGameRead(id) {
      var appid = String(id || "");
      return !!appid && (readGames.has(appid) || fixedReadIds().has(appid));
    }

    function ensureSystemLists() {
      var changed = false;
      Object.keys(SYSTEM_LIST_DEFAULTS).forEach(function (id) {
        var existing = rivers.find(function (river) { return river.id === id; });
        if (existing) {
          if (existing.kind !== "list") { existing.kind = "list"; changed = true; }
          if (existing.title !== listDefaultTitle(id)) { existing.title = listDefaultTitle(id); changed = true; }
          if (!Array.isArray(existing.ids)) { existing.ids = []; changed = true; }
          existing.color = normalizeListColor(existing.color || listDefaultColor(id));
          existing.markRead = typeof existing.markRead === "boolean" ? existing.markRead : listDefaultRead(id);
          existing.recommended = typeof existing.recommended === "boolean" ? existing.recommended : listDefaultRecommended(id);
          existing.listType = id;
          existing.listSort = normalizeListSort(existing.listSort);
          existing.filters = normalizeRiverFilters({ sort: "river" });
          existing.config = {
            listType: id,
            color: existing.color,
            markRead: existing.markRead,
            recommended: existing.recommended,
            sort: existing.listSort
          };
          return;
        }
        var now = Date.now();
        rivers.push(normalizeRiver({
          id: id,
          kind: "list",
          title: listDefaultTitle(id),
          ids: [],
          position: null,
          createdAt: now,
          updatedAt: now,
          config: {
            listType: id,
            color: listDefaultColor(id),
            markRead: listDefaultRead(id),
            recommended: listDefaultRecommended(id),
            sort: "river"
          }
        }));
        changed = true;
      });
      rivers = rivers.filter(Boolean).sort(riverOrder);
      if (changed) saveRivers();
    }

    function syncFavoriteRiver() {
      var existing = rivers.find(function (river) { return river.id === "favorites"; });
      if (!existing) {
        ensureSystemLists();
        existing = rivers.find(function (river) { return river.id === "favorites"; });
      }
      if (!existing) return false;
      var favoriteIds = Array.from(favorites).map(String).filter(function (appid) { return !!gameMap[appid]; });
      var favoriteSet = new Set(favoriteIds);
      var oldIds = existing.ids.slice();
      var nextIds = oldIds.filter(function (id) { return favoriteSet.has(id); });
      favoriteIds.forEach(function (id) { if (nextIds.indexOf(id) < 0) nextIds.push(id); });
      var oldPosition = existing.position;
      var currentId = oldPosition === null ? "" : (oldIds[oldPosition] || "");
      var nextPosition = currentId && nextIds.indexOf(currentId) >= 0 ? nextIds.indexOf(currentId) : (nextIds.length ? Math.min(oldPosition === null ? 0 : oldPosition, nextIds.length - 1) : null);
      var changed = oldIds.join("\u0000") !== nextIds.join("\u0000") || oldPosition !== nextPosition;
      existing.ids = nextIds;
      existing.position = nextPosition;
      existing.kind = "list";
      existing.title = listDefaultTitle("favorites");
      existing.listType = "favorites";
      existing.listSort = normalizeListSort(existing.listSort);
      existing.color = normalizeListColor(existing.color || listDefaultColor("favorites"));
      existing.markRead = typeof existing.markRead === "boolean" ? existing.markRead : listDefaultRead("favorites");
      existing.recommended = typeof existing.recommended === "boolean" ? existing.recommended : listDefaultRecommended("favorites");
      existing.filters = normalizeRiverFilters({ sort: "river" });
      existing.config = { listType: "favorites", color: existing.color, markRead: existing.markRead, recommended: existing.recommended, sort: existing.listSort };
      if (changed) existing.updatedAt = Date.now();
      invalidateFixedReadIds();
      return changed;
    }

    function syncImportedRiver(kind, appids) {
      var definition = systemListDefaults(kind) ? { id: kind, title: listDefaultTitle(kind) } : null;
      if (!definition) return { added: 0, removed: 0, total: 0, ignored: 0 };
      ensureSystemLists();
      var incoming = [];
      var incomingSeen = new Set();
      var ignored = 0;
      (Array.isArray(appids) ? appids : []).forEach(function (value) {
        var appid = String(value || "").trim();
        if (!/^\d+$/.test(appid) || !gameMap[appid] || incomingSeen.has(appid)) {
          if (!incomingSeen.has(appid)) ignored++;
          return;
        }
        incomingSeen.add(appid);
        incoming.push(appid);
      });

      var existing = rivers.find(function (river) { return river.id === definition.id; });
      var oldIds = existing ? existing.ids.slice() : [];
      var incomingSet = new Set(incoming);
      var oldSet = new Set(oldIds);
      var added = incoming.filter(function (appid) { return !oldSet.has(appid); }).length;
      var removed = oldIds.filter(function (appid) { return !incomingSet.has(appid); }).length;
      var nextIds = incoming.slice();
      if (!existing && !nextIds.length) return { added: 0, removed: 0, total: 0, ignored: ignored };
      var oldPosition = existing ? existing.position : null;
      var currentId = existing && oldPosition !== null ? (oldIds[oldPosition] || "") : "";
      var nextPosition = currentId && nextIds.indexOf(currentId) >= 0 ? nextIds.indexOf(currentId) : (nextIds.length ? Math.min(oldPosition === null ? 0 : oldPosition, nextIds.length - 1) : null);
      var changed = !existing || added > 0 || removed > 0 || oldIds.join("\u0000") !== nextIds.join("\u0000") || oldPosition !== nextPosition;
      if (!existing) {
        existing = {
          id: definition.id,
          title: definition.title,
          kind: "list",
          color: listDefaultColor(definition.id),
          markRead: listDefaultRead(definition.id),
          recommended: listDefaultRecommended(definition.id),
          listType: definition.id,
          listSort: "river",
          filters: normalizeRiverFilters({ sort: "river" }),
          ids: nextIds,
          position: nextPosition,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          isDefault: false,
          config: {
            listType: definition.id,
            color: listDefaultColor(definition.id),
            markRead: listDefaultRead(definition.id),
            recommended: listDefaultRecommended(definition.id),
            sort: "river"
          }
        };
        rivers.push(existing);
      } else {
        existing.kind = "list";
        existing.listType = definition.id;
        existing.listSort = normalizeListSort(existing.listSort);
        existing.color = normalizeListColor(existing.color || listDefaultColor(definition.id));
        existing.markRead = typeof existing.markRead === "boolean" ? existing.markRead : listDefaultRead(definition.id);
        existing.recommended = typeof existing.recommended === "boolean" ? existing.recommended : listDefaultRecommended(definition.id);
        existing.filters = normalizeRiverFilters(existing.filters);
        existing.ids = nextIds;
        existing.position = nextPosition;
        if (changed) existing.updatedAt = Date.now();
      }
      invalidateFixedReadIds();
      rivers.sort(riverOrder);
      if (changed) saveRivers();
      return { added: added, removed: removed, total: nextIds.length, ignored: ignored };
    }

    function initializeRiverPosition() {
      var river = activeRiver();
      if (!river || !river.ids.length) return;
      var requestedId = String(state.detailId || "");
      var requestedPosition = requestedId ? river.ids.indexOf(requestedId) : -1;
      var nextPosition = river.id === "explore" || requestedPosition < 0 ? 0 : requestedPosition;
      if (river.position === nextPosition) return;
      river.position = nextPosition;
      river.updatedAt = Date.now();
      if (river.id !== "explore") saveRivers();
    }

    function createExploreRiver(ids, firstId) {
      var orderedIds = (Array.isArray(ids) ? ids : []).map(String).filter(function (id, index, values) {
        return !!gameMap[id] && values.indexOf(id) === index;
      });
      var first = String(firstId || "");
      if (first && gameMap[first] && gameAllowedBySettings(gameMap[first])) {
        orderedIds = [first].concat(orderedIds.filter(function (id) { return id !== first; }));
      }
      return {
        id: "explore",
        title: "探索河道",
        kind: "explore",
        filters: normalizeExploreDefaults(portalSettings.exploreDefaults),
        ids: orderedIds,
        position: orderedIds.length ? 0 : null,
        createdAt: 0,
        updatedAt: Date.now()
      };
    }

    function shuffleIds(ids) {
      for (var index = ids.length - 1; index > 0; index--) {
        var swap = Math.floor(Math.random() * (index + 1));
        var current = ids[index];
        ids[index] = ids[swap];
        ids[swap] = current;
      }
      return ids;
    }

    function exploreReferenceIds() {
      var ids = new Set();
      listRivers().forEach(function (list) {
        if (!list.recommended) return;
        list.ids.forEach(function (id) { if (gameMap[id]) ids.add(String(id)); });
      });
      return Array.from(ids);
    }

    function exploreClusterIds() {
      var clusterIds = new Set();
      exploreReferenceIds().forEach(function (id) {
        var game = gameMap[id];
        if (!game || !gameAllowedBySettings(game) || !game.clusterId) return;
        clusterIds.add(game.clusterId);
      });
      return clusterIds;
    }

    function exploreTagHeat() {
      var referenceIds = exploreReferenceIds();
      if (!referenceIds.length) return null;
      var heat = Object.create(null);
      referenceIds.forEach(function (id) {
        var game = gameMap[id];
        if (!gameAllowedBySettings(game)) return;
        var seenTags = new Set();
        (game && Array.isArray(game.tags) ? game.tags : []).forEach(function (value, index) {
          var key = game.tagKeys[index];
          if (!key || EXPLORE_COMMON_TAGS.has(key) || seenTags.has(key) || tagBlacklistKeys.has(key)) return;
          seenTags.add(key);
          heat[key] = (heat[key] || 0) + 1;
        });
      });
      return Object.keys(heat).length ? heat : null;
    }

    function exploreGameWeight(id, heat) {
      var game = gameMap[id];
      if (!game || !heat || !gameAllowedBySettings(game)) return 0;
      var seenTags = new Set();
      return (Array.isArray(game.tags) ? game.tags : []).reduce(function (total, value, index) {
        var key = game.tagKeys[index];
        if (!key || EXPLORE_COMMON_TAGS.has(key) || seenTags.has(key) || tagBlacklistKeys.has(key)) return total;
        seenTags.add(key);
        return total + Number(heat[key] || 0);
      }, 0);
    }

    function buildExploreBucketOrder(ids, mode, heat, clusterIds) {
      var source = shuffleIds(ids.slice());
      if (source.length < 2) return source;
      var target = Math.floor(source.length / 2);
      var priority = [];
      if (mode === "tag_weighted" && heat) {
        var weighted = source.map(function (id) {
          var weight = Math.max(0, exploreGameWeight(id, heat));
          var random = Math.random();
          return { id: id, weight: weight, key: weight > 0 && random > 0 ? -Math.log(random) / weight : Number.POSITIVE_INFINITY };
        }).filter(function (item) { return item.weight > 0; });
        weighted.sort(function (a, b) {
          if (a.key !== b.key) return a.key - b.key;
          return b.weight - a.weight || String(a.id).localeCompare(String(b.id));
        });
        priority = weighted.slice(0, target).map(function (item) { return item.id; });
      } else if (mode === "cluster" && clusterIds && clusterIds.size) {
        priority = shuffleIds(source.filter(function (id) {
          var game = gameMap[id];
          return !!(game && game.clusterId && clusterIds.has(game.clusterId));
        })).slice(0, target);
      }
      if (!priority.length) priority = shuffleIds(source).slice(0, target);
      var prioritySet = new Set(priority);
      var available = shuffleIds(source.filter(function (id) { return !prioritySet.has(id); }));
      var result = [];
      var priorityIndex = 0;
      var baseIndex = 0;
      while (priorityIndex < priority.length || baseIndex < available.length) {
        if (priorityIndex < priority.length) result.push(priority[priorityIndex++]);
        if (baseIndex < available.length) result.push(available[baseIndex++]);
      }
      return result;
    }

    function prepareExploreRiver(firstId, prefetchedIds) {
      var sourceIds = games.map(function (game) { return game.appid; });
      var unread = [];
      var read = [];
      sourceIds.forEach(function (id) {
        (isGameRead(id) ? read : unread).push(id);
      });
      var first = String(firstId || "");
      var hasFirst = !!first && gameMap[first] && gameAllowedBySettings(gameMap[first]);
      if (hasFirst) {
        unread = unread.filter(function (id) { return id !== first; });
        read = read.filter(function (id) { return id !== first; });
      }
      var mode = normalizeExploreSort(portalSettings.exploreSort);
      var heat = mode === "tag_weighted" ? exploreTagHeat() : null;
      var clusterIds = mode === "cluster" ? exploreClusterIds() : null;
      var unreadOrder = buildExploreBucketOrder(unread, mode, heat, clusterIds);
      var readOrder = buildExploreBucketOrder(read, mode, heat, clusterIds);
      var generatedIds = (hasFirst ? [first] : []).concat(unreadOrder, readOrder);
      var cachedIds = Array.isArray(prefetchedIds) ? prefetchedIds.filter(function (id) {
        return !!gameMap[String(id)] && gameAllowedBySettings(gameMap[String(id)]);
      }).map(String) : [];
      var seen = new Set(cachedIds);
      var orderedIds = cachedIds.concat(generatedIds.filter(function (id) { return !seen.has(id); }));
      exploreRiver = createExploreRiver(orderedIds, firstId);
      scheduleNextExplorePrefetch();
    }

    function riverOrder(a, b) {
      var specialOrder = { default: 0, favorites: 1, wishlist: 2, owned: 3 };
      var aSpecial = Object.prototype.hasOwnProperty.call(specialOrder, a.id);
      var bSpecial = Object.prototype.hasOwnProperty.call(specialOrder, b.id);
      if (aSpecial && bSpecial) return specialOrder[a.id] - specialOrder[b.id];
      if (aSpecial) return -1;
      if (bSpecial) return 1;
      if (isListRiver(a) && !isListRiver(b)) return -1;
      if (!isListRiver(a) && isListRiver(b)) return 1;
      return Number(b.createdAt || 0) - Number(a.createdAt || 0) || String(a.title).localeCompare(String(b.title), "zh-Hant");
    }

    function isProtectedRiver(id) {
      return String(id) === "explore" || String(id) === "default" || !!systemListDefaults(id);
    }

    function activeRiver() {
      if (riverInitializationPending) return null;
      if (state.riverId === "explore") return exploreRiver;
      return rivers.find(function (river) { return river.id === state.riverId; }) || null;
    }

    function riverItemMatchesReadFilter(id) {
      var isRead = isGameRead(id);
      return riverReadMode === "read" ? isRead : riverReadMode === "unread" ? !isRead : true;
    }

    function compareGamesForSort(a, b, sort, query) {
      var diff = 0;
      if (sort === "relevance") diff = relevanceScore(b, query) - relevanceScore(a, query) || b.updatedNs - a.updatedNs;
      else if (sort === "updated") diff = b.updatedNs - a.updatedNs;
      else if (sort === "release") diff = (b.releaseYear || 0) - (a.releaseYear || 0);
      else if (sort === "name") diff = a.name.localeCompare(b.name, "zh-Hant");
      else if (sort === "price_asc") diff = compareNullable(priceValueFor(a), priceValueFor(b), false);
      else if (sort === "price_desc") diff = compareNullable(priceValueFor(a), priceValueFor(b), true);
      else if (sort === "review") diff = b.reviewPercent - a.reviewPercent || b.reviewCount - a.reviewCount;
      else if (sort === "review_count") diff = b.reviewCount - a.reviewCount || b.reviewPercent - a.reviewPercent;
      return diff || a.name.localeCompare(b.name, "zh-Hant") || a.appid.localeCompare(b.appid);
    }

    function sortRiverIds(river, ids, sort) {
      if (!isListRiver(river)) return ids;
      var mode = normalizeListSort(sort || river.listSort);
      if (mode === "river") return ids;
      if (mode === "river_reverse") return ids.slice().reverse();
      var query = normalizeText(state.q);
      var indexed = ids.map(function (id, index) { return { id: id, index: index, game: gameMap[id] }; }).filter(function (entry) { return !!entry.game; });
      indexed.sort(function (a, b) { return compareGamesForSort(a.game, b.game, mode, query) || a.index - b.index; });
      return indexed.map(function (entry) { return entry.id; });
    }

    function riverIdsForReadFilter(river, includeId) {
      if (!river) return [];
      var forcedId = includeId ? String(includeId) : "";
      var filters = river.filters ? buildFilterContext(river.filters) : null;
      var ids = river.ids.filter(function (id) {
        var game = gameMap[id];
        if (!game || (filters && !gameMatchesFilters(game, river.filters, filters))) return false;
        return id === forcedId || riverItemMatchesReadFilter(id);
      });
      return sortRiverIds(river, ids, river.listSort);
    }

    function currentRiverViewCacheKey(river, includeId) {
      return JSON.stringify([
        river.id,
        river.updatedAt,
        river.ids.length,
        river.listSort,
        String(includeId || ""),
        riverReadMode,
        readGamesVersion,
        settingsVisibilityVersion,
        priceSnapshotVersion,
        state.q,
        Array.from(state.topics),
        normalizeTopicMode(state.topicMode),
        Array.from(state.authors),
        state.price,
        state.minPrice,
        state.maxPrice,
        state.saleOnly,
        state.minDiscount,
        state.maxDiscount,
        state.rating,
        state.minYear,
        state.maxYear,
        state.language,
        state.favoritesOnly,
        state.demoOnly,
        state.sort
      ]);
    }

    function riverIdsForCurrentView(river, includeId) {
      if (!river) return [];
      if (activeRiver() !== river) return riverIdsForReadFilter(river, includeId);
      var cacheKey = currentRiverViewCacheKey(river, includeId);
      if (riverViewCache.key === cacheKey && riverViewCache.ids) return riverViewCache.ids;
      var forcedId = includeId ? String(includeId) : "";
      var filters = buildFilterContext(state);
      var ids = river.ids.filter(function (id) {
        var game = gameMap[id];
        return !!game && gameMatchesFilters(game, state, filters) && (id === forcedId || riverItemMatchesReadFilter(id));
      });
      ids = sortRiverIds(river, ids, isListRiver(river) ? state.sort : "river");
      riverViewCache = { key: cacheKey, ids: ids };
      return ids;
    }

    function riverProgress(river) {
      if (!river) return "0 / 0";
      if (river.id === "explore") {
        var exploreIds = riverIdsForCurrentView(river);
        var explored = exploreIds.filter(function (id) { return isGameRead(id); }).length;
        return explored + " / " + exploreIds.length;
      }
      var ids = riverIdsForCurrentView(river);
      var currentId = river.position === null ? "" : (river.ids[river.position] || "");
      var currentIndex = ids.indexOf(currentId);
      return (currentIndex < 0 ? 0 : currentIndex + 1) + " / " + ids.length;
    }

    function riverProgressPercent(river) {
      if (!river) return 0;
      if (river.id === "explore") {
        var exploreIds = riverIdsForCurrentView(river);
        var exploreTotal = exploreIds.length;
        if (!exploreTotal) return 0;
        var exploreRead = exploreIds.filter(function (id) { return isGameRead(id); }).length;
        return Math.min(100, exploreRead / exploreTotal * 100);
      }
      var ids = riverIdsForCurrentView(river);
      if (!ids.length || river.position === null) return 0;
      var currentId = river.ids[river.position] || "";
      var currentIndex = ids.indexOf(currentId);
      if (currentIndex < 0) return 0;
      return Math.min(100, (currentIndex + 1) / ids.length * 100);
    }

    function riverPosition(river, id) {
      return river ? river.ids.indexOf(String(id)) : -1;
    }

    function snapshotFilters() {
      return normalizeRiverFilters({
        q: state.q,
        topics: Array.from(state.topics),
        topicMode: normalizeTopicMode(state.topicMode),
        authors: Array.from(state.authors),
        price: state.price,
        minPrice: state.minPrice,
        maxPrice: state.maxPrice,
        saleOnly: state.saleOnly,
        minDiscount: state.minDiscount,
        maxDiscount: state.maxDiscount,
        rating: state.rating,
        minYear: state.minYear,
        maxYear: state.maxYear,
        language: state.language,
        demoOnly: state.demoOnly,
        sort: state.sort
      });
    }

    function restoreRiverFilters(filters) {
      var normalized = normalizeRiverFilters(filters);
      return {
        q: normalized.q,
        topics: new Set(normalized.topics),
        topicMode: normalized.topicMode,
        authors: new Set(normalized.authors),
        price: normalized.price,
        minPrice: normalized.minPrice,
        maxPrice: normalized.maxPrice,
        saleOnly: normalized.saleOnly,
        minDiscount: normalized.minDiscount,
        maxDiscount: normalized.maxDiscount,
        rating: normalized.rating,
        minYear: normalized.minYear,
        maxYear: normalized.maxYear,
        language: normalized.language,
        demoOnly: normalized.demoOnly,
        sort: normalized.sort || "relevance",
        riverId: "",
        detailId: ""
      };
    }

    function riverTitle(filters) {
      var normalized = normalizeRiverFilters(filters);
      var parts = [];
      if (normalized.topics.length) {
        parts.push(normalized.topics.join(normalized.topicMode === "all" && normalized.topics.length > 1 ? " + " : " "));
      }
      parts = parts.concat(normalized.authors);
      if (normalized.q) parts.push(normalized.q);
      if (!parts.length) return "搜尋河道";
      return parts.join(" ");
    }

    function hasSearchRiverCondition() {
      return !!(pendingSearch || state.q || state.topics.size || state.authors.size);
    }

    function searchScopeFilters(filters) {
      var normalized = normalizeRiverFilters(filters);
      return normalizeRiverFilters({
        q: normalized.q,
        topics: normalized.topics,
        topicMode: normalized.topicMode,
        authors: normalized.authors,
        sort: "river"
      });
    }

    function pendingSearchRiver() {
      if (activeRiver()) return null;
      var filters = snapshotFilters();
      var scopeFilters = searchScopeFilters(filters);
      var scopeContext = buildFilterContext(scopeFilters);
      var source = pendingSearch && pendingSearch.source ? pendingSearch.source : (state.authors.size ? "author" : state.topics.size ? "tag" : "query");
      var sourceAppId = pendingSearch && pendingSearch.sourceAppId ? String(pendingSearch.sourceAppId) : "";
      var defaultRiver = exploreRiver;
      var sourceIds = pendingSearch && Array.isArray(pendingSearch.sourceIds) ? pendingSearch.sourceIds : (Array.isArray(pendingRiverSourceIds) ? pendingRiverSourceIds : (defaultRiver ? defaultRiver.ids : []));
      if (!pendingSearch && !state.q && !state.topics.size && !state.authors.size) return null;
      var ids = sourceIds.filter(function (id) {
        return !!gameMap[id] && gameMatchesFilters(gameMap[id], scopeFilters, scopeContext);
      });
      return {
        id: "pending-search",
        title: pendingSearch && pendingSearch.title ? pendingSearch.title : riverTitle(filters),
        kind: "search",
        config: { source: source, filters: filters, sourceAppId: sourceAppId },
        filters: filters,
        ids: ids,
        position: null,
        createdAt: 0,
        updatedAt: 0,
        pending: true
      };
    }

    function ensureRiverForState(results, id) {
      var current = activeRiver();
      var currentIndex = riverPosition(current, id);
      if (current && currentIndex >= 0) {
        current.position = currentIndex;
        current.updatedAt = Date.now();
        if (current.id !== "explore") saveRivers();
        return current;
      }
      var pending = pendingSearchRiver();
      if (!pending) return null;
      var filters = snapshotFilters();
      var ids = pending.ids.slice();
      var requestedId = String(id);
      if (ids.indexOf(requestedId) < 0 && gameMap[requestedId]) ids.push(requestedId);
      if (ids.length <= 1) return null;
      var now = Date.now();
      var river = normalizeRiver({
        id: "river-" + now + "-" + Math.floor(Math.random() * 1000000),
        title: pending.title || riverTitle(filters),
        kind: "search",
        filters: filters,
        ids: ids,
        position: Math.max(0, ids.indexOf(String(id))),
        createdAt: now,
        updatedAt: now,
        config: pending.config
      });
      rivers = rivers.filter(function (item) { return item.id !== river.id; });
      rivers.push(river);
      rivers.sort(riverOrder);
      state.riverId = river.id;
      pendingSearch = null;
      pendingRiverSourceIds = null;
      saveRivers();
      showPortalToast("你建立了新搜尋河道「" + displayRiverTitle(river) + "」");
      return river;
    }

    function createSimilarGamesRiver(id) {
      var sourceGame = gameMap[String(id || "")];
      if (!sourceGame || !sourceGame.clusterId) return;
      var similarIds = games.filter(function (game) {
        return game.appid !== sourceGame.appid && game.clusterId === sourceGame.clusterId && gameAllowedBySettings(game);
      }).map(function (game) { return game.appid; });
      if (!similarIds.length) {
        showPortalToast("找不到其他同聚類遊戲");
        return;
      }
      shuffleIds(similarIds);
      pendingSearch = {
        source: "similar",
        sourceAppId: sourceGame.appid,
        title: "類似《" + displayName(sourceGame) + "》的遊戲",
        sourceIds: similarIds
      };
      pendingRiverSourceIds = similarIds.slice();
      state = restoreRiverFilters({ sort: "river" });
      state.riverId = "";
      state.detailId = "";
      detailEssayTab = "player";
      riverVisibleCount = loadBatchSize;
      syncUrl(true);
      render();
      showPortalToast("已暫存類似遊戲結果；滑過結果後會保存搜尋河道");
    }

    function jumpToTop() {
      if (isMobileLayout()) lockMobileReadObserver(700);
      var root = document.documentElement;
      var body = document.body;
      var previousRootBehavior = root.style.scrollBehavior;
      var previousBodyBehavior = body.style.scrollBehavior;
      root.style.scrollBehavior = "auto";
      body.style.scrollBehavior = "auto";
      window.scrollTo(0, 0);
      root.scrollTop = 0;
      body.scrollTop = 0;
      root.style.scrollBehavior = previousRootBehavior;
      body.style.scrollBehavior = previousBodyBehavior;
    }

    function centerRiverGame(id) {
      if (isMobileLayout()) lockMobileReadObserver(700);
      var selector = isMobileLayout() ? '[data-mobile-game-card="' + String(id) + '"]' : '[data-open-game="' + String(id) + '"]';
      var target = el.gameList.querySelector(selector);
      if (!target) return;
      var root = document.documentElement;
      var body = document.body;
      var previousRootBehavior = root.style.scrollBehavior;
      var previousBodyBehavior = body.style.scrollBehavior;
      root.style.scrollBehavior = "auto";
      body.style.scrollBehavior = "auto";
      target.scrollIntoView({ block: isMobileLayout() ? "start" : "center", inline: "nearest", behavior: "auto" });
      root.style.scrollBehavior = previousRootBehavior;
      body.style.scrollBehavior = previousBodyBehavior;
    }

    function openRiver(id, stayInRiver) {
      var river = String(id) === "explore" ? exploreRiver : rivers.find(function (item) { return item.id === String(id); });
      if (!river) return;
      pendingSearch = null;
      pendingRiverSourceIds = null;
      var restored = restoreRiverFilters(river.filters);
      if (isListRiver(river)) restored.sort = normalizeListSort(river.listSort);
      var savedId = river.position === null ? "" : (river.ids[river.position] || "");
      restored.riverId = river.id;
      restored.detailId = "";
      state = restored;
      var visibleIds = riverIdsForCurrentView(river);
      var focusId = visibleIds.indexOf(savedId) >= 0 ? savedId : (visibleIds[0] || "");
      restored.detailId = stayInRiver ? "" : focusId;
      state = restored;
      if (stayInRiver && focusId) {
        var focusIndex = visibleIds.indexOf(focusId);
        riverVisibleCount = Math.max(loadBatchSize, Math.min(visibleIds.length, Math.ceil((focusIndex + 1) / loadBatchSize) * loadBatchSize));
      } else {
        riverVisibleCount = loadBatchSize;
      }
      syncUrl(false);
      closeFilters();
      render();
      if (stayInRiver && focusId) centerRiverGame(focusId); else jumpToTop();
    }

    function deleteRiver(id) {
      id = String(id);
      if (isProtectedRiver(id)) return;
      rivers = rivers.filter(function (river) { return river.id !== id; });
      if (state.riverId === id) {
        var defaultRiver = exploreRiver;
        state = restoreRiverFilters(defaultRiver ? defaultRiver.filters : { sort: "river" });
        state.riverId = "explore";
        riverVisibleCount = loadBatchSize;
      }
      saveRivers();
      syncUrl(true);
      render();
    }

    function updateRiverPosition(id) {
      var river = activeRiver();
      var index = riverPosition(river, id);
      if (!river || index < 0) return;
      river.position = index;
      river.updatedAt = Date.now();
      if (river.id !== "explore") saveRivers();
    }

    function riverHasDynamicFilter(river) {
      return !!(river && river.kind === "search" && (river.filters.price === "sale" || river.filters.saleOnly || river.filters.minDiscount !== "" || river.filters.maxDiscount !== "" || river.filters.favoritesOnly));
    }

    function riverGameMatches(game, filters, keepUnresolvedSale, context) {
      var saleFilter = filters.price === "sale" || filters.saleOnly || Number(filters.minDiscount || 0) > 0 || (filters.maxDiscount !== "" && filters.maxDiscount !== null && filters.maxDiscount !== undefined);
      if (saleFilter && keepUnresolvedSale) {
        var saleInfo = liveSaleInfo(game);
        var unresolved = !saleInfo.record || saleInfo.status === "unseen" || saleInfo.record.status === "error";
        if (unresolved) {
          var fallbackFilters = Object.assign({}, filters, { price: "all", saleOnly: false, minDiscount: "", maxDiscount: "" });
          return gameMatchesFilters(game, fallbackFilters, buildFilterContext(fallbackFilters));
        }
      }
      return gameMatchesFilters(game, filters, context || buildFilterContext(filters));
    }

    function reconcileDynamicRivers() {
      var changed = syncFavoriteRiver();
      rivers.forEach(function (river) {
        if (!riverHasDynamicFilter(river)) return;
        var oldIds = river.ids.slice();
        var oldPosition = river.position;
        var currentId = oldPosition === null ? "" : (oldIds[oldPosition] || "");
        var knownIds = new Set(oldIds);
        var filterContext = buildFilterContext(river.filters);
        var nextIds = oldIds.filter(function (id) {
          var game = gameMap[id];
          return !!game && riverGameMatches(game, river.filters, true, filterContext);
        });
        games.forEach(function (game) {
          if (knownIds.has(game.appid)) return;
          if (riverGameMatches(game, river.filters, false, filterContext)) nextIds.push(game.appid);
        });
        var nextPosition = null;
        if (currentId && nextIds.indexOf(currentId) >= 0) nextPosition = nextIds.indexOf(currentId);
        else if (oldPosition !== null && nextIds.length) nextPosition = Math.min(oldPosition, nextIds.length - 1);
        if (nextIds.join("\u0000") !== oldIds.join("\u0000") || nextPosition !== oldPosition) {
          river.ids = nextIds;
          river.position = nextPosition;
          river.updatedAt = Date.now();
          changed = true;
        }
      });
      if (changed) {
        rivers.sort(riverOrder);
        saveRivers();
      }
      var current = activeRiver();
      if (state.detailId && current && current.id !== "explore" && riverPosition(current, state.detailId) < 0) {
        state.detailId = "";
      detailEssayTab = "player";
        syncUrl(true);
      }
    }

    function updateStorageNote() {
      if (!el || !el.storageNote) return;
      if (!storageWorks) {
        el.storageNote.hidden = false;
        el.storageNote.textContent = "目前瀏覽器不允許使用 IndexedDB 保存清單、河道、閱讀狀態與名稱顯示偏好；本次工作階段仍可正常瀏覽。";
      } else {
        el.storageNote.hidden = true;
      }
    }

    function refreshSettingsCaches() {
      tagBlacklistKeys = new Set(portalSettings.tagBlacklist.map(normalizeText));
      settingsVisibilityVersion += 1;
    }

    function isTagBlacklisted(value) {
      return tagBlacklistKeys.has(normalizeText(value));
    }

    function isAdultGame(game) {
      return !!(game && game.isAdult);
    }

    function gameAllowedBySettings(game) {
      if (!game) return false;
      if (game.allowedSettingsVersion === settingsVisibilityVersion) return game.allowedBySettings;
      game.allowedBySettings = (portalSettings.adultEnabled || !isAdultGame(game)) && !game.topicKeys.some(function (key) {
        return tagBlacklistKeys.has(key);
      });
      game.allowedSettingsVersion = settingsVisibilityVersion;
      return game.allowedBySettings;
    }

    function visibleTopicGroups(game) {
      return game.topicGroups.map(function (group) {
        return { kind: group.kind, values: group.values.filter(function (value, index) { return !tagBlacklistKeys.has(group.keys[index]); }) };
      }).filter(function (group) { return group.values.length; });
    }

    function allTopicNames() {
      var values = Object.create(null);
      games.forEach(function (game) {
        game.topics.forEach(function (value) { values[value] = true; });
      });
      return Object.keys(values).sort(function (a, b) { return a.localeCompare(b, "zh-Hant"); });
    }

    function countTopicValues() {
      var counts = Object.create(null);
      games.forEach(function (game) {
        if (!gameAllowedBySettings(game)) return;
        game.topics.forEach(function (value) {
          counts[value] = (counts[value] || 0) + 1;
        });
      });
      return counts;
    }

    function sortedOptions(counts) {
      return Object.keys(counts).sort(function (a, b) {
        return counts[b] - counts[a] || a.localeCompare(b, "zh-Hant");
      });
    }

    function readUrlState() {
      var params = new URLSearchParams(window.location.search);
      var route = String(params.get("river") || "explore");
      var riverId = "explore";
      if (route === "explore") riverId = "explore";
      else if (route.indexOf("list:") === 0 && route.slice(5)) riverId = route.slice(5);
      else if (route.indexOf("search:") === 0 && route.slice(7)) riverId = route.slice(7);
      return {
        q: "",
        topics: new Set(),
        topicMode: "any",
        authors: new Set(),
        price: "all",
        minPrice: "",
        maxPrice: "",
        saleOnly: false,
        minDiscount: "",
        maxDiscount: "",
        rating: "0",
        minYear: "",
        maxYear: "",
        language: "all",
        demoOnly: false,
        sort: "river",
        riverId: riverId,
        detailId: params.get("game") || ""
      };
    }

    function restoreRiverStateFromUrl() {
      var requestedRiverId = String(state.riverId || "explore");
      var requestedDetailId = String(state.detailId || "");
      var selectedRiver = requestedRiverId === "explore" ? exploreRiver : rivers.find(function (river) { return river.id === requestedRiverId; });
      if (!selectedRiver) {
        requestedRiverId = "explore";
        selectedRiver = exploreRiver;
      }
      var restoredState = restoreRiverFilters(selectedRiver && selectedRiver.filters ? selectedRiver.filters : portalSettings.exploreDefaults);
      restoredState.riverId = requestedRiverId;
      restoredState.detailId = requestedDetailId;
      if (selectedRiver && isListRiver(selectedRiver)) restoredState.sort = normalizeListSort(selectedRiver.listSort);
      state = restoredState;
      return selectedRiver;
    }

    function syncUrl(replace) {
      try {
        var url = new URL(window.location.href);
        var params = url.searchParams;
        ["q", "price", "min_price", "max_price", "sale", "discount", "max_discount", "rating", "year_from", "year_to", "language", "favorites", "demo", "sort", "page", "game", "river", "topic", "topic_mode", "tag", "genre", "author", "mobile", "m"].forEach(function (key) { params.delete(key); });
        var routeId = String(state.riverId || "explore");
        var routeRiver = routeId === "explore" ? exploreRiver : rivers.find(function (river) { return river.id === routeId; });
        var route = routeId === "explore" || !routeRiver ? "explore" : (routeRiver.kind === "list" ? "list:" : "search:") + routeRiver.id;
        params.set("river", route);
        if (state.detailId) params.set("game", state.detailId);
        if (mobilePreview) params.set("mobile", "1");
        var query = params.toString();
        var target = url.pathname + (query ? "?" + query : "") + url.hash;
        if (replace) window.history.replaceState({}, "", target);
        else window.history.pushState({}, "", target);
      } catch (error) {}
    }

    function gameMatches(game) {
      return gameMatchesFilters(game, state);
    }

    function buildFilterContext(filters) {
      var source = filters || {};
      var topicValues = Array.isArray(source.topics) ? source.topics : Array.from(source.topics || []);
      var authorValues = Array.isArray(source.authors) ? source.authors : Array.from(source.authors || []);
      var pricePair = normalizePricePair(source.minPrice, source.maxPrice);
      var discountPair = normalizeDiscountPair(source.minDiscount, source.maxDiscount);
      return {
        query: normalizeText(source.q),
        topics: topicValues.map(normalizeText),
        topicMode: normalizeTopicMode(source.topicMode),
        authors: authorValues,
        price: String(source.price || "all"),
        saleOnly: !!source.saleOnly,
        hasMinDiscount: discountPair.minDiscount !== "",
        minDiscount: discountPair.minDiscount !== "" ? Number(discountPair.minDiscount) : 0,
        hasMaxDiscount: discountPair.maxDiscount !== "",
        maxDiscount: discountPair.maxDiscount !== "" ? Number(discountPair.maxDiscount) : DISCOUNT_SLIDER_MAX,
        hasMinPrice: pricePair.minPrice !== "",
        minPrice: pricePair.minPrice !== "" ? Number(pricePair.minPrice) : 0,
        hasMaxPrice: pricePair.maxPrice !== "",
        maxPrice: pricePair.maxPrice !== "" ? Number(pricePair.maxPrice) : 0,
        rating: Number(source.rating || 0),
        minYear: Number(source.minYear || 0),
        maxYear: Number(source.maxYear || 0),
        language: String(source.language || "all"),
        favoritesOnly: !!source.favoritesOnly,
        demoOnly: !!source.demoOnly
      };
    }

    function gameMatchesFilters(game, filters, context) {
      if (!gameAllowedBySettings(game)) return false;
      var activeFilters = context || buildFilterContext(filters);
      if (activeFilters.query && game.searchText.indexOf(activeFilters.query) === -1) return false;
      if (activeFilters.topics.length) {
        var topicMatched = activeFilters.topicMode === "all"
          ? activeFilters.topics.every(function (topic) { return game.topicSet.has(topic); })
          : activeFilters.topics.some(function (topic) { return game.topicSet.has(topic); });
        if (!topicMatched) return false;
      }
      if (activeFilters.authors.length && !activeFilters.authors.every(function (author) { return game.authorSet.has(author); })) return false;
      if (activeFilters.price === "free" && !game.is_free) return false;
      if (activeFilters.price === "paid" && game.is_free) return false;
      if (activeFilters.saleOnly || activeFilters.price === "sale" || activeFilters.hasMinDiscount || activeFilters.hasMaxDiscount) {
        var saleInfo = liveSaleInfo(game);
        if ((activeFilters.price === "sale" || activeFilters.saleOnly) && !saleInfo.isSale) return false;
        if (activeFilters.hasMinDiscount && (!saleInfo.isSale || saleInfo.discountPercent < activeFilters.minDiscount)) return false;
        if (activeFilters.hasMaxDiscount) {
          if (activeFilters.maxDiscount === 0) {
            if (saleInfo.isSale && saleInfo.discountPercent > 0) return false;
          } else if (!saleInfo.isSale || saleInfo.discountPercent > activeFilters.maxDiscount) {
            return false;
          }
        }
      }
      if (activeFilters.hasMinPrice || activeFilters.hasMaxPrice) {
        var gamePrice = priceValueFor(game);
        if (gamePrice === null) return false;
        if (activeFilters.hasMinPrice && gamePrice < activeFilters.minPrice) return false;
        if (activeFilters.hasMaxPrice && gamePrice > activeFilters.maxPrice) return false;
      }
      if (activeFilters.rating > 0 && game.reviewPercent < activeFilters.rating) return false;
      if (activeFilters.minYear && (game.releaseYear === null || game.releaseYear < activeFilters.minYear)) return false;
      if (activeFilters.maxYear && (game.releaseYear === null || game.releaseYear > activeFilters.maxYear)) return false;
      if (activeFilters.language !== "all" && !hasLanguage(game, activeFilters.language)) return false;
      if (activeFilters.favoritesOnly && !favorites.has(game.appid)) return false;
      if (activeFilters.demoOnly && !game.hasDemo) return false;
      return true;
    }

    function languageTier(game) {
      var hasTraditional = game.languages.some(function (row) { return row.name === "繁體中文" && hasLanguageFeature(row); });
      if (hasTraditional) return "traditional";
      if (game.languages.some(function (row) { return (row.name === "繁體中文" || row.name === "簡體中文") && hasLanguageFeature(row); })) return "chinese";
      return "none";
    }

    function hasLanguage(game, requirement) {
      var hasTraditional = game.languages.some(function (row) { return row.name === "繁體中文" && hasLanguageFeature(row); });
      var hasChinese = game.languages.some(function (row) { return (row.name === "繁體中文" || row.name === "簡體中文") && hasLanguageFeature(row); });
      if (requirement === "traditional") return hasTraditional;
      if (requirement === "chinese") return hasChinese;
      if (requirement === "none") return !hasChinese;
      return false;
    }

    function relevanceScore(game, query) {
      if (!query) return 0;
      var original = game.nameKey;
      var translated = game.translatedNameKey;
      var subtitle = game.subtitleKey;
      if (original === query || translated === query) return 1000;
      if (original.indexOf(query) === 0 || translated.indexOf(query) === 0) return 850;
      if (original.indexOf(query) >= 0 || translated.indexOf(query) >= 0) return 700;
      if (subtitle.indexOf(query) >= 0) return 600;
      if (game.topicKeys.some(function (topic) { return topic.indexOf(query) >= 0; })) return 450;
      return 100;
    }

    function getResults() {
      if (riverInitializationPending && state.detailId && gameMap[state.detailId]) return [gameMap[state.detailId]];
      var query = normalizeText(state.q);
      var river = activeRiver();
      if (river) {
        return riverIdsForCurrentView(river).map(function (id) { return gameMap[id]; }).filter(Boolean);
      }
      if (Array.isArray(pendingRiverSourceIds)) {
        var snapshot = snapshotFilters();
        var snapshotContext = buildFilterContext(snapshot);
        return pendingRiverSourceIds.map(function (id) { return gameMap[id]; }).filter(function (game) {
          return !!game && gameMatchesFilters(game, snapshot, snapshotContext);
        });
      }
      var stateContext = buildFilterContext(state);
      var result = games.filter(function (game) { return gameMatchesFilters(game, state, stateContext); });
      result.sort(function (a, b) { return compareGamesForSort(a, b, normalizeSort(state.sort, "relevance"), query); });
      return result;
    }

    function compareNullable(a, b, descending) {
      var aNull = a === null || a === undefined || Number.isNaN(a);
      var bNull = b === null || b === undefined || Number.isNaN(b);
      if (aNull && bNull) return 0;
      if (aNull) return 1;
      if (bNull) return -1;
      return descending ? b - a : a - b;
    }

    function livePriceInfo(game) {
      var saleInfo = liveSaleInfo(game);
      var record = saleInfo.record;
      if (!record || record.status === "error") {
        return { current: basePrice(game), original: game.price_original || basePrice(game), value: game.is_free ? 0 : parsePriceText(basePrice(game)), isSale: false, saleEnd: null, discountPercent: 0, syncedAt: 0 };
      }
      var current = record.priceCurrent || basePrice(game);
      var original = record.priceOriginal || game.price_original || current;
      var value = record.priceValue;
      if (saleInfo.status === "expired") {
        current = original;
        value = record.originalValue;
      }
      return {
        current: current,
        original: original,
        value: Number.isFinite(value) ? value : parsePriceText(current),
        isSale: saleInfo.isSale,
        saleEnd: saleInfo.saleEnd,
        discountPercent: saleInfo.isSale ? saleInfo.discountPercent : 0,
        syncedAt: record.syncedAt
      };
    }

    function displayPrice(game) { return livePriceInfo(game).current; }

    function displayOriginalPrice(game) { return livePriceInfo(game).original; }

    function priceValueFor(game) {
      var value = livePriceInfo(game).value;
      return value === null || value === undefined || Number.isNaN(value) ? null : value;
    }

    function salePriceHtml(game) {
      var info = livePriceInfo(game);
      var historical = historicalLowBadgeHtml(game);
      if (info.isSale) {
        var original = info.original && info.original !== info.current ? '<span class="price-original">' + escapeHtml(info.original) + '</span>' : "";
        var discount = info.discountPercent > 0 ? '<span class="sale-discount">-' + escapeHtml(info.discountPercent) + '% OFF</span>' : "";
        return '<div class="price"><span class="sale-price">' + escapeHtml(info.current) + '</span>' + original + discount + historical + '</div>';
      }
      return '<div class="price">' + escapeHtml(info.current) + historical + '</div>';
    }

    function historicalLowInfo(game) {
      var low = game && game.historicalLow;
      if (!low || !Number.isFinite(Number(low.priceValue))) return null;
      return {
        label: String(low.priceLabel || ("NT$ " + formatNumber(low.priceValue))),
        value: Number(low.priceValue)
      };
    }

    function isHistoricalLow(game) {
      var low = historicalLowInfo(game);
      var current = priceValueFor(game);
      return !!(low && current !== null && Number.isFinite(current) && Math.abs(current - low.value) < 0.01);
    }

    function historicalLowBadgeHtml(game) {
      return isHistoricalLow(game) ? '<span class="historical-low-badge">史低</span>' : "";
    }

    function historicalLowNoteHtml(game) {
      var low = historicalLowInfo(game);
      return low && !isHistoricalLow(game) ? '<span class="historical-low-note">（史低 ' + escapeHtml(low.label) + '）</span>' : "";
    }

    function scoreHtml(game) {
      if (!game.reviewCount) return '<div class="score no-score">尚無評價</div>';
      return '<div class="score">' + escapeHtml(game.reviewPercent) + '% 好評<small>' + escapeHtml(formatNumber(game.reviewCount)) + ' 則評論</small></div>';
    }

    function formatNumber(value) {
      return Number(value || 0).toLocaleString("zh-TW");
    }

    function imageHtml(url, className, alt, loading) {
      var safe = safeUrl(url);
      if (!safe) return '<div class="game-cover missing">暫無圖片</div>';
      return '<img class="' + className + '" src="' + escapeHtml(safe) + '" alt="' + escapeHtml(alt) + '" loading="' + (loading || "lazy") + '" referrerpolicy="no-referrer">';
    }

    function renderOptionLists() {
      var topicQuery = normalizeText(el.topicSearch.value);
      var allTopics = sortedOptions(topicCounts);
      var visibleTopics = allTopics.filter(function (topic) {
        return !topicQuery || normalizeText(topic).indexOf(topicQuery) >= 0 || state.topics.has(topic);
      });
      Array.from(state.topics).forEach(function (topic) {
        if (allTopics.indexOf(topic) >= 0 && visibleTopics.indexOf(topic) < 0) visibleTopics.push(topic);
      });
      el.topicOptions.innerHTML = visibleTopics.length ? visibleTopics.map(function (topic) {
        return checkboxHtml("topic", topic, topicCounts[topic] || 0, state.topics.has(topic));
      }).join("") : '<span class="meta-line">找不到類型、標籤或目錄</span>';
    }

    function checkboxHtml(type, value, count, checked) {
      return '<label class="checkbox-row"><input type="checkbox" data-filter-type="' + type + '" data-filter-value="' + escapeHtml(value) + '"' + (checked ? ' checked' : '') + '><span>' + escapeHtml(value) + '</span><em>' + escapeHtml(count) + '</em></label>';
    }

    function renderActiveFilters() {
      var chips = [];
      if (state.q) chips.push(chipHtml("搜尋：「" + state.q + "」", "query", "0"));
      if (state.topics.size > 1 && normalizeTopicMode(state.topicMode) === "all") chips.push(chipHtml("標籤比對：全部符合", "topicMode", "any"));
      state.topics.forEach(function (topic) { chips.push(chipHtml("標籤：" + topic, "topic", topic)); });
      state.authors.forEach(function (author) { chips.push(chipHtml("作者：" + author, "author", author)); });
      if (state.price !== "all") chips.push(chipHtml(state.price === "free" ? "免費" : "付費", "price", "all"));
      var discountText = discountRangeText(state.minDiscount, state.maxDiscount);
      if (state.saleOnly || discountText !== "不限") chips.push(chipHtml(discountText !== "不限" ? "折扣 " + discountText : "特價中", "sale", "0"));
      if (state.rating !== "0") chips.push(chipHtml("好評 ≥ " + state.rating + "%", "rating", "0"));
      if (state.language !== "all") chips.push(chipHtml(languageLabel(state.language), "language", "all"));
      if (state.demoOnly) chips.push(chipHtml("有試玩版", "demo", "0"));
      var priceText = priceRangeText(state.minPrice, state.maxPrice);
      if (priceText !== "不限") chips.push(chipHtml("價格 " + priceText, "priceRange", "0"));
      if (state.minYear || state.maxYear) chips.push(chipHtml("年份範圍", "yearRange", "0"));
      el.activeFilters.innerHTML = chips.join("");
    }

    function chipHtml(label, type, value) {
      return '<span class="active-chip">' + escapeHtml(label) + '<button type="button" data-remove-type="' + type + '" data-remove-value="' + escapeHtml(value) + '" aria-label="移除' + escapeHtml(label) + '">×</button></span>';
    }

    function languageLabel(value) {
      var labels = { traditional: "繁體中文", chinese: "中文", none: "無中文" };
      return labels[value] || value;
    }

    function similarGamesButtonHtml(game) {
      var available = !!(game && game.clusterId);
      var label = available ? "類似遊戲" : "無聚類資料";
      var title = available ? "建立類似遊戲河道" : "這款遊戲沒有聚類資料";
      return '<button type="button" class="button similar-link" data-similar-games="' + escapeHtml(game ? game.appid : "") + '"' + (available ? '' : ' disabled') + ' aria-label="' + escapeHtml(title) + '" title="' + escapeHtml(title) + '">' + label + '</button>';
    }

    function displayRiverTitle(river) {
      if (river && river.title) return river.title;
      if (!river) return "";
      if (river.id === "explore") return "探索河道";
      if (systemListDefaults(river.id)) return listDefaultTitle(river.id);
      return "搜尋河道";
    }

    function renderRivers() {
      var current = activeRiver() || pendingSearchRiver();
      el.riverReadFilter.value = riverReadMode;
      el.riverCount.textContent = current ? riverProgress(current) : "";
      el.riverToggle.setAttribute("aria-expanded", String(!riversCollapsed));
      el.riverToggle.textContent = riversCollapsed ? "展開搜尋河道" : "收起搜尋河道";
      var listShortcuts = listRivers().slice().sort(riverOrder);
      var shortcutHtml = '<button type="button" class="river-shortcut explore' + (current && current.id === "explore" ? ' active' : '') + '" data-open-river="explore" title="探索河道（' + escapeHtml(exploreRiver ? riverProgress(exploreRiver) : "0 / 0") + '）" aria-label="開啟探索河道">探索河道</button>';
      shortcutHtml += listShortcuts.map(function (river) {
        var title = displayRiverTitle(river);
        var active = current && current.id === river.id;
        return '<button type="button" class="river-shortcut ' + escapeHtml(listColorClass(river)) + (active ? ' active' : '') + '" data-open-river="' + escapeHtml(river.id) + '" title="' + escapeHtml(title + "　" + riverProgress(river)) + '" aria-label="開啟' + escapeHtml(title) + '">' + escapeHtml(title) + '</button>';
      }).join("");
      el.riverShortcuts.innerHTML = shortcutHtml;
      var searchRivers = rivers.filter(function (river) { return river.kind === "search"; }).slice().sort(riverOrder);
      var searchHtml = searchRivers.map(function (river) {
        var active = current && current.id === river.id;
        var title = displayRiverTitle(river);
        return '<div class="river-item"><button type="button" class="river-main search-river-main' + (active ? ' active' : '') + '" data-open-river="' + escapeHtml(river.id) + '" aria-label="開啟' + escapeHtml(title) + '"><span class="river-copy"><span class="river-title">' + escapeHtml(title) + '</span><span class="river-progress" aria-hidden="true"><i style="width:' + riverProgressPercent(river) + '%"></i></span></span><span class="river-meta">' + escapeHtml(riverProgress(river)) + '</span></button><button type="button" class="river-delete" data-delete-river="' + escapeHtml(river.id) + '" aria-label="刪除' + escapeHtml(title) + '">×</button></div>';
      }).join("");
      if (!riversCollapsed && current && current.pending) {
        searchHtml = '<div class="river-pending"><strong>' + escapeHtml(displayRiverTitle(current)) + '</strong><span>尚未保存；滑過結果後會加入搜尋河道</span></div>' + searchHtml;
      }
      el.riverList.innerHTML = riversCollapsed ? "" : (searchHtml || '<div class="river-empty">尚未保存搜尋河道。輸入搜尋、標籤或作者後滑過結果即可保存。</div>');
      var displayCurrent = current || exploreRiver;
      el.mobileRiverTitle.textContent = displayCurrent ? displayRiverTitle(displayCurrent) : "探索河道";
      el.mobileRiverProgress.textContent = displayCurrent ? riverProgress(displayCurrent) : "0 / 0";
      var mobileShortcutHtml = '<button type="button" class="mobile-river-option' + (current && current.id === "explore" ? ' active' : '') + '" data-open-river="explore"><span>探索河道</span><em>' + escapeHtml(exploreRiver ? riverProgress(exploreRiver) : "0 / 0") + '</em></button>' + listShortcuts.map(function (river) {
        var active = current && current.id === river.id;
        var title = displayRiverTitle(river);
        return '<button type="button" class="mobile-river-option' + (active ? ' active' : '') + '" data-open-river="' + escapeHtml(river.id) + '"><span>' + escapeHtml(title) + '</span><em>' + escapeHtml(riverProgress(river)) + '</em></button>';
      }).join("");
      if (el.mobileRiverShortcuts) el.mobileRiverShortcuts.innerHTML = mobileShortcutHtml;
      else el.mobileRiverList.innerHTML = mobileShortcutHtml;
      if (el.mobileSearchRiverList) {
        el.mobileSearchRiverList.hidden = riversCollapsed;
        var mobileSearchHtml = searchRivers.map(function (river) {
          var active = current && current.id === river.id;
          return '<button type="button" class="mobile-river-option search-river-option' + (active ? ' active' : '') + '" data-open-river="' + escapeHtml(river.id) + '"><span>' + escapeHtml(displayRiverTitle(river)) + '</span><em>' + escapeHtml(riverProgress(river)) + '</em></button>';
        }).join("");
        if (!riversCollapsed && current && current.pending) {
          mobileSearchHtml = '<div class="river-pending"><strong>' + escapeHtml(displayRiverTitle(current)) + '</strong><span>尚未保存；滑過結果後會加入搜尋河道</span></div>' + mobileSearchHtml;
        }
        el.mobileSearchRiverList.innerHTML = mobileSearchHtml || '<div class="river-empty">尚未保存搜尋河道</div>';
      }
      if (el.mobileSearchRiverToggle) {
        el.mobileSearchRiverToggle.textContent = riversCollapsed ? "展開" : "收起";
        el.mobileSearchRiverToggle.setAttribute("aria-expanded", String(!riversCollapsed));
      }
    }

    function renderResults() {
      if (isMobileLayout()) lockMobileReadObserver(700);
      lastResults = getResults();
      var current = activeRiver() || pendingSearchRiver();
      riverVisibleCount = Math.max(loadBatchSize, Math.min(riverVisibleCount, lastResults.length || loadBatchSize));
      var visible = lastResults.slice(0, riverVisibleCount);
      var shownStart = visible.length ? 1 : 0;
      var shownEnd = visible.length ? visible.length : 0;
      var riverText = current ? ' <span>／河道進度 ' + escapeHtml(riverProgress(current)) + '</span>' : '';
      el.resultCount.innerHTML = '找到 ' + escapeHtml(formatNumber(lastResults.length)) + ' 款 <span>／目前顯示第 ' + escapeHtml(shownStart) + '–' + escapeHtml(shownEnd) + ' 款</span>' + riverText;
      if (!visible.length) {
        el.gameList.innerHTML = '<div class="empty-state"><strong>沒有符合條件的遊戲</strong>請清除部分標籤或放寬價格、年份與評價篩選。</div>';
      } else {
        el.gameList.innerHTML = visible.map(gameRowHtml).join("");
      }
      refreshMobileTitleMarquees();
      refreshMobileCoreMarquees();
      observeMobileReadCards();
      renderPagination();
      renderActiveFilters();
      renderRivers();
    }

    function refreshMobileTitleMarquees() {
      if (!isMobileLayout()) return;
      var titleNodes = el.gameList.querySelectorAll(".mobile-game-title");
      Array.prototype.forEach.call(titleNodes, function (titleNode) {
        var textNode = titleNode.querySelector(".mobile-game-title-text");
        if (!textNode) return;
        titleNode.classList.remove("is-overflow");
        textNode.style.removeProperty("--mobile-title-shift");
        textNode.style.removeProperty("--mobile-title-duration");
        var availableWidth = titleNode.clientWidth;
        var textWidth = Math.ceil(textNode.getBoundingClientRect().width);
        if (availableWidth > 0 && textWidth > availableWidth + 2) {
          textNode.style.setProperty("--mobile-title-shift", String(availableWidth - textWidth) + "px");
          textNode.style.setProperty("--mobile-title-duration", Math.max(6, Math.min(14, textWidth / 28)) + "s");
          titleNode.classList.add("is-overflow");
        }
      });
    }

    function refreshMobileCoreMarquees() {
      if (!isMobileLayout()) return;
      var listNodes = el.gameList.querySelectorAll(".mobile-summary-core-list");
      Array.prototype.forEach.call(listNodes, function (listNode) {
        var trackNode = listNode.querySelector(".mobile-summary-core-track");
        if (!trackNode) return;
        listNode.classList.remove("is-overflow");
        trackNode.style.removeProperty("--mobile-core-shift");
        trackNode.style.removeProperty("--mobile-core-duration");
        var availableWidth = listNode.clientWidth;
        var contentWidth = Math.ceil(trackNode.getBoundingClientRect().width);
        if (availableWidth > 0 && contentWidth > availableWidth + 2) {
          trackNode.style.setProperty("--mobile-core-shift", String(availableWidth - contentWidth) + "px");
          trackNode.style.setProperty("--mobile-core-duration", Math.max(8, Math.min(18, contentWidth / 26)) + "s");
          listNode.classList.add("is-overflow");
        }
      });
    }

    function markMobileCardRead(id) {
      var appid = String(id || "");
      var game = gameMap[appid];
      if (!game || !gameAllowedBySettings(game)) return;
      var river = activeRiver();
      if (river && riverPosition(river, appid) >= 0) updateRiverPosition(appid);
      var shouldCreateSearchRiver = !river && hasSearchRiverCondition();
      if (!isGameRead(appid)) markGameRead(appid);
      if (!shouldCreateSearchRiver) {
        renderRivers();
        return;
      }
      var newRiver = ensureRiverForState(lastResults, appid);
      if (!newRiver) {
        renderRivers();
        return;
      }
      syncUrl(true);
      renderResultsPreservingMobileCard(appid);
    }

    function lockMobileReadObserver(delay) {
      mobileReadLayoutLockUntil = Math.max(mobileReadLayoutLockUntil, Date.now() + Number(delay || 0));
    }

    function noteMobileScroll() {
      if (!isMobileLayout()) return;
      var nextY = window.scrollY;
      if (mobileReadLastScrollY === null) {
        mobileReadLastScrollY = nextY;
        return;
      }
      if (Math.abs(nextY - mobileReadLastScrollY) < 0.5) return;
      mobileReadLastScrollY = nextY;
      if (Date.now() < mobileReadLayoutLockUntil) return;
      mobileReadScrollSerial += 1;
      mobileReadLastScrollAt = Date.now();
    }

    function observeMobileReadCards() {
      if (mobileReadObserver) mobileReadObserver.disconnect();
      mobileReadObserver = null;
      mobileReadVisibleCards = new WeakMap();
      if (!isMobileLayout() || typeof window.IntersectionObserver !== "function") return;
      mobileReadLastScrollY = window.scrollY;
      var cards = el.gameList.querySelectorAll("[data-mobile-game-card]");
      if (!cards.length) return;
      mobileReadObserver = new IntersectionObserver(function (entries) {
        var viewportBottom = window.innerHeight || document.documentElement.clientHeight || 0;
        Array.prototype.forEach.call(entries, function (entry) {
          var card = entry.target;
          if (entry.isIntersecting) {
            mobileReadVisibleCards.set(card, { scrollSerial: mobileReadScrollSerial, enteredAt: Date.now() });
            return;
          }
          var visibleState = mobileReadVisibleCards.get(card);
          if (!visibleState) return;
          if (Date.now() < mobileReadLayoutLockUntil) return;
          if (visibleState.scrollSerial === mobileReadScrollSerial || mobileReadLastScrollAt < visibleState.enteredAt) return;
          var rect = card.getBoundingClientRect();
          if (rect.bottom <= 0 || rect.top >= viewportBottom) markMobileCardRead(card.getAttribute("data-mobile-game-card"));
        });
      }, { threshold: 0 });
      Array.prototype.forEach.call(cards, function (card) { mobileReadObserver.observe(card); });
    }

    function gameRowHtml(game) {
      if (isMobileLayout()) return mobileGameCardHtml(game);
      var topicEntries = visibleTopicGroups(game).reduce(function (all, group) {
        return all.concat(group.values.map(function (value) { return { value: value, kind: group.kind }; }));
      }, []);
      var topics = topicEntries.slice(0, 7).map(function (entry) { return topicPillHtml(entry.value, entry.kind); }).join("");
      var title = displayName(game);
      var favorite = favorites.has(game.appid);
      return '<a class="game-row" href="?game=' + encodeURIComponent(game.appid) + '" data-open-game="' + escapeHtml(game.appid) + '">' +
        imageHtml(game.header_image, "game-cover", title, "lazy") +
        '<div class="game-main"><h3>' + escapeHtml(title) + '</h3>' +
        '<div class="game-summary">' + escapeHtml(game.summary || "暫無摘要。") + '</div><div class="tag-line">' + topics + '</div><div class="language-line">' + languageHtml(game.languages) + '</div></div>' +
        '<div class="game-side"><button type="button" class="favorite-button' + (favorite ? ' active' : '') + '" data-favorite-id="' + escapeHtml(game.appid) + '" aria-label="' + (favorite ? '取消收藏' : '加入收藏') + '" aria-pressed="' + String(favorite) + '">' + (favorite ? '★' : '☆') + '</button>' + scoreHtml(game) + salePriceHtml(game) + '<div class="meta-line">' + escapeHtml(game.release_year || "年份未知") + '</div></div></a>';
    }

    function mobileIconSvg(kind, active) {
      if (kind === "steam") return '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="16.8" cy="7.2" r="3.7"></circle><circle cx="7.1" cy="16.8" r="2.6"></circle><path d="M9.5 15.8l4.5-5.3M4.7 15.4l-2.8-1.1M9 18l4.8 2"></path></svg>';
      if (kind === "database") return '<svg viewBox="0 0 24 24" aria-hidden="true"><ellipse cx="12" cy="5" rx="7" ry="3"></ellipse><path d="M5 5v7c0 1.7 3.1 3 7 3s7-1.3 7-3V5M5 12v7c0 1.7 3.1 3 7 3s7-1.3 7-3v-7"></path></svg>';
      if (kind === "similar") return '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="6" r="2.5"></circle><circle cx="18" cy="6" r="2.5"></circle><circle cx="12" cy="18" r="2.5"></circle><path d="m8.2 7.1 2.5 8M15.8 7.1l-2.5 8M8.7 6h6.6"></path></svg>';
      if (kind === "essay") return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 8h14l-7 8z"></path></svg>';
      if (kind === "chevron") return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"></path></svg>';
      return '<svg viewBox="0 0 24 24" aria-hidden="true"' + (active ? ' class="filled"' : '') + '><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-2.9-5.6 2.9 1.1-6.2L3 9.6l6.2-.9L12 3Z"></path></svg>';
    }

    function mobileSimilarActionHtml(game, extraClass) {
      var available = !!(game && game.clusterId);
      var classes = "mobile-icon-action" + (extraClass ? " " + extraClass : "") + " similar";
      var title = available ? "建立類似遊戲河道" : "這款遊戲沒有聚類資料";
      return '<button type="button" class="' + classes + '" data-similar-games="' + escapeHtml(game.appid) + '"' + (available ? '' : ' disabled') + ' aria-label="' + escapeHtml(title) + '" title="' + escapeHtml(title) + '">' + mobileIconSvg("similar") + '</button>';
    }

    function mobileGameActionsHtml(game, location) {
      var favorite = favorites.has(game.appid);
      var steamUrl = 'https://store.steampowered.com/app/' + encodeURIComponent(game.appid) + '/';
      var steamDbUrl = 'https://steamdb.info/app/' + encodeURIComponent(game.appid) + '/';
      return '<div class="mobile-game-actions mobile-game-actions-' + location + '" aria-label="遊戲快捷操作">' +
        '<a class="mobile-icon-action steam" href="' + steamUrl + '" target="_blank" rel="noopener" aria-label="前往 Steam">' + mobileIconSvg("steam") + '</a>' +
        '<a class="mobile-icon-action steamdb" href="' + steamDbUrl + '" target="_blank" rel="noopener" aria-label="前往 SteamDB">' + mobileIconSvg("database") + '</a>' +
        mobileSimilarActionHtml(game, "") +
        '<button type="button" class="mobile-icon-action favorite' + (favorite ? ' active' : '') + '" data-favorite-id="' + escapeHtml(game.appid) + '" aria-label="' + (favorite ? '取消收藏' : '加入收藏') + '" aria-pressed="' + String(favorite) + '">' + mobileIconSvg("star", favorite) + '</button></div>';
    }

    function mobileEssayFooterActionsHtml(game) {
      var favorite = favorites.has(game.appid);
      var steamUrl = 'https://store.steampowered.com/app/' + encodeURIComponent(game.appid) + '/';
      var steamDbUrl = 'https://steamdb.info/app/' + encodeURIComponent(game.appid) + '/';
      return '<a class="mobile-icon-action mobile-essay-action steam" href="' + steamUrl + '" target="_blank" rel="noopener" aria-label="前往 Steam" title="前往 Steam">' + mobileIconSvg("steam") + '</a>' +
        '<a class="mobile-icon-action mobile-essay-action steamdb" href="' + steamDbUrl + '" target="_blank" rel="noopener" aria-label="前往 SteamDB" title="前往 SteamDB">' + mobileIconSvg("database") + '</a>' +
        mobileSimilarActionHtml(game, "mobile-essay-action") +
        '<button type="button" class="mobile-icon-action mobile-essay-action favorite' + (favorite ? ' active' : '') + '" data-favorite-id="' + escapeHtml(game.appid) + '" aria-label="' + (favorite ? '取消收藏' : '加入收藏') + '" aria-pressed="' + String(favorite) + '" title="' + (favorite ? '取消收藏' : '加入收藏') + '">' + mobileIconSvg("star", favorite) + '</button>';
    }

    function mobileEssayRegionHtml(game, title) {
      if (!expandedMobileGameIds.has(game.appid)) return "";
      if (game.detailStatus === "error") {
        return '<section class="mobile-player-essay" data-mobile-essay="' + escapeHtml(game.appid) + '"><div class="mobile-essay-status"><strong>玩家心得載入失敗</strong><button type="button" class="button" data-retry-mobile-detail="' + escapeHtml(game.appid) + '">重試</button></div></section>';
      }
      if (game.detailStatus !== "ready") {
        return '<section class="mobile-player-essay" data-mobile-essay="' + escapeHtml(game.appid) + '"><div class="mobile-essay-status">正在載入圖文心得…</div></section>';
      }
      var hasImprovement = Boolean(String(game.improvement_essay || "").trim());
      var activeTab = hasImprovement && mobileEssayTabs[game.appid] === "improvement" ? "improvement" : "player";
      var screenshotUrls = activeTab === "player" ? game.screenshots.slice(0, 12).map(safeUrl).filter(Boolean) : [];
      var bodyText = activeTab === "improvement" ? game.improvement_essay : game.player_essay;
      var switcherHtml = hasImprovement
        ? '<div class="mobile-essay-switcher" role="tablist" aria-label="切換閱讀內容">' +
            '<button type="button" class="mobile-essay-tab' + (activeTab === "player" ? ' active' : '') + '" data-mobile-essay-tab="player" data-mobile-essay-id="' + escapeHtml(game.appid) + '" role="tab" aria-selected="' + String(activeTab === "player") + '">✍ 玩家心得</button>' +
            '<button type="button" class="mobile-essay-tab' + (activeTab === "improvement" ? ' active' : '') + '" data-mobile-essay-tab="improvement" data-mobile-essay-id="' + escapeHtml(game.appid) + '" role="tab" aria-selected="' + String(activeTab === "improvement") + '">💡 改進建議</button>' +
          '</div>'
        : '';
      var footerSwitchHtml = hasImprovement
        ? '<button type="button" class="mobile-switch-essay" data-mobile-essay-tab="' + (activeTab === "player" ? "improvement" : "player") + '" data-mobile-essay-id="' + escapeHtml(game.appid) + '">' + (activeTab === "player" ? '改進建議' : '玩家心得') + '</button>'
        : '';
      return '<section class="mobile-player-essay' + (activeTab === "improvement" ? ' is-improvement' : '') + '" data-mobile-essay="' + escapeHtml(game.appid) + '">' +
        switcherHtml +
        '<div class="mobile-essay-copy">' + essayHtml(bodyText, game.appid, screenshotUrls, title) + '</div>' +
        '<footer class="mobile-essay-footer' + (hasImprovement ? ' has-switch' : '') + '">' + mobileEssayFooterActionsHtml(game) + footerSwitchHtml + '<button type="button" class="mobile-collapse-essay" data-mobile-essay-toggle="' + escapeHtml(game.appid) + '">收起</button></footer>' +
      '</section>';
    }

    function mobilePriceHtml(game) {
      var info = livePriceInfo(game);
      var classes = ["mobile-fact-price"];
      if (info.isSale) classes.push("sale-price");
      if (isHistoricalLow(game)) classes.push("historical-low-price");
      return '<span class="' + classes.join(" ") + '">' + escapeHtml(info.current) + '</span>';
    }

    function mobileGameCardHtml(game) {
      var title = displayName(game);
      var cover = safeUrl(game.header_image);
      var coverHtml = cover ? '<img class="mobile-game-cover-image" src="' + escapeHtml(cover) + '" alt="" loading="lazy" referrerpolicy="no-referrer" aria-hidden="true">' : '<div class="mobile-game-cover-missing">暫無封面</div>';
      var genreGroup = visibleTopicGroups(game).find(function (group) { return group.kind === "genre"; });
      var genres = genreGroup ? genreGroup.values.map(function (value) { return topicPillHtml(value, "genre"); }).join("") : "";
      var coreLabels = game.corePointLabels.map(function (label) { return '<span>' + escapeHtml(label) + '</span>'; }).join("");
      var review = game.reviewCount ? escapeHtml(game.reviewPercent) + '% 好評' : '尚無評價';
      var price = mobilePriceHtml(game);
      var language = languageText(game.languages);
      var expanded = expandedMobileGameIds.has(game.appid);
      var summaryCore = coreLabels ? '<div class="mobile-summary-core" aria-label="遊戲三大重點"><div class="mobile-summary-core-list"><div class="mobile-summary-core-track">' + coreLabels + '</div></div></div>' : '';
      return '<article class="mobile-game-card" data-mobile-game-card="' + escapeHtml(game.appid) + '"><section class="mobile-game-visual">' + coverHtml + '<div class="mobile-game-shade"></div><div class="mobile-game-overlay"><div class="mobile-game-title-row"><h3 class="mobile-game-title" title="' + escapeHtml(title) + '"><span class="mobile-game-title-text">' + escapeHtml(title) + '</span></h3>' + mobileGameActionsHtml(game, "cover") + '</div>' + (genres ? '<div class="mobile-genre-strip">' + genres + '</div>' : '') + '<div class="mobile-game-facts"><span class="mobile-fact-language ' + (language === "無中文" ? "language-none" : "") + '">' + escapeHtml(language) + '</span><span class="mobile-fact-primary"><span>' + review + '</span><span>' + price + '</span></span></div></div></section><section class="mobile-summary-row"><p>' + escapeHtml(game.summary || '暫無摘要。') + '</p><button type="button" class="mobile-essay-toggle" data-mobile-essay-toggle="' + escapeHtml(game.appid) + '" aria-expanded="' + String(expanded) + '" aria-label="' + (expanded ? '收起玩家心得' : '展開玩家心得') + '" title="' + (expanded ? '收起玩家心得' : '展開玩家心得') + '">' + mobileIconSvg("essay") + '</button></section>' + summaryCore + mobileEssayRegionHtml(game, title) + '</article>';
    }

    function topicPillHtml(value, kind) {
      var source = kind === "genre" || kind === "category" ? kind : "tag";
      return '<button type="button" class="tag link topic-pill ' + source + '" data-topic-source="' + source + '" data-quick-filter-type="topic" data-quick-filter-value="' + escapeHtml(value) + '">' + escapeHtml(value) + '</button>';
    }

    function companyLinks(values) {
      if (!values.length) return '<span>未知</span>';
      return values.map(function (value) {
        return '<button type="button" class="company-link" data-quick-filter-type="author" data-quick-filter-value="' + escapeHtml(value) + '">' + escapeHtml(value) + '</button>';
      }).join("、");
    }

    function loadMoreRiverResults() {
      if (!(activeRiver() || pendingSearchRiver()) || riverVisibleCount >= lastResults.length) return;
      riverVisibleCount = Math.min(lastResults.length, riverVisibleCount + loadBatchSize);
      renderResults();
    }

    function observeRiverLoadMore() {
      if (riverLoadObserver) riverLoadObserver.disconnect();
      if (!(activeRiver() || pendingSearchRiver()) || riverVisibleCount >= lastResults.length || typeof window.IntersectionObserver !== "function") return;
      var sentinel = document.getElementById("riverLoadSentinel");
      if (!sentinel) return;
      riverLoadObserver = riverLoadObserver || new IntersectionObserver(function (entries) {
        if (entries.some(function (entry) { return entry.isIntersecting; })) loadMoreRiverResults();
      }, { rootMargin: "0px 0px 600px 0px" });
      riverLoadObserver.observe(sentinel);
    }

    function renderPagination() {
      if (riverVisibleCount < lastResults.length) {
        el.pagination.innerHTML = '<button type="button" class="button river-load-more" id="riverLoadSentinel" data-river-load-more>繼續載入</button>';
        observeRiverLoadMore();
      } else {
        el.pagination.innerHTML = "";
        if (riverLoadObserver) riverLoadObserver.disconnect();
      }
    }

    function applyLoadedDetail(game, detail) {
      game.core_points = Array.isArray(detail && detail.core_points) ? detail.core_points.map(String) : [];
      game.player_essay = String(detail && detail.player_essay || "");
      game.improvement_essay = String(detail && detail.improvement_essay || "");
      game.screenshots = Array.isArray(detail && detail.screenshots) ? detail.screenshots.map(String) : [];
      game.detailStatus = "ready";
      game.detailError = "";
    }

    function loadGameDetail(game, retry) {
      if (!game) return Promise.reject(new Error("找不到遊戲"));
      if (game.detailStatus === "ready" && !retry) return Promise.resolve(game);
      if (detailRequests[game.appid] && !retry) return detailRequests[game.appid];
      game.detailStatus = "loading";
      game.detailError = "";
      var request = Promise.resolve(dataAdapter.loadDetail(game.appid)).then(function (detail) {
        applyLoadedDetail(game, detail);
        delete detailRequests[game.appid];
        if (state.detailId === game.appid) render();
        return game;
      }).catch(function (error) {
        delete detailRequests[game.appid];
        game.detailStatus = "error";
        game.detailError = error && error.message ? String(error.message) : "詳情資料載入失敗";
        if (state.detailId === game.appid) render();
        throw error;
      });
      detailRequests[game.appid] = request;
      return request;
    }

    function renderDetailStatus(game) {
      var failed = game.detailStatus === "error";
      var title = failed ? "詳情載入失敗" : "正在載入遊戲詳情";
      var message = failed ? escapeHtml(game.detailError || "這款遊戲的詳情暫時無法讀取。") : "心得、核心要點與截圖載入中…";
      el.detail.innerHTML = '<article class="detail-card"><div class="detail-content"><h1>《' + escapeHtml(displayName(game)) + '》</h1><div class="about-box"><strong>' + title + '</strong><p>' + message + '</p>' + (failed ? '<button type="button" class="button" data-retry-detail="' + escapeHtml(game.appid) + '">重試載入</button> ' : '') + '<button type="button" class="button ghost" id="detailHome">回到河道</button></div></div></article>';
      var home = document.getElementById("detailHome");
      if (home) home.addEventListener("click", closeDetail);
    }

    function renderDetail(game) {
      if (!game || !gameAllowedBySettings(game)) {
        state.detailId = "";
      detailEssayTab = "player";
        syncUrl(true);
        render();
        return;
      }
      var sourceResults = lastResults.length ? lastResults : getResults();
      var river = activeRiver();
      if (river && riverPosition(river, game.appid) >= 0) updateRiverPosition(game.appid);
      var navigationIds = river ? riverIdsForCurrentView(river, game.appid) : sourceResults.map(function (item) { return item.appid; });
      if (navigationIds.indexOf(game.appid) < 0) navigationIds = [game.appid];
      markGameRead(game.appid);
      var currentPosition = navigationIds.indexOf(game.appid);
      var previous = currentPosition > 0 ? gameMap[navigationIds[currentPosition - 1]] : null;
      var next = currentPosition >= 0 && currentPosition < navigationIds.length - 1 ? gameMap[navigationIds[currentPosition + 1]] : null;
      var title = displayName(game);
      var subtitleParts = [];
      var alternateTitle = displayTraditionalNames ? game.name : game.translated_name;
      [alternateTitle, game.subtitle].forEach(function (value) {
        var text = String(value || "").trim();
        if (!text || normalizeText(text) === normalizeText(title) || subtitleParts.some(function (part) { return normalizeText(part) === normalizeText(text); })) return;
        subtitleParts.push(text);
      });
      var subtitle = subtitleParts.length ? '<div class="detail-subtitle">' + escapeHtml(subtitleParts.join("｜")) + '</div>' : '';
      var classification = visibleTopicGroups(game).reduce(function (all, group) {
        return all.concat(group.values.map(function (value) { return topicPillHtml(value, group.kind); }));
      }, []).join("");
      var developers = companyLinks(game.developers);
      var publishers = companyLinks(game.publishers);
      var review = game.reviewCount ? escapeHtml(game.review.description || "社群評價") + "　" + escapeHtml(game.reviewPercent) + "% 好評（" + escapeHtml(formatNumber(game.reviewCount)) + " 則）" : "尚無評價";
      var language = languageHtml(game.languages);
      var favorite = favorites.has(game.appid);
      var steamAction = '<span class="steam-action">' + (game.hasDemo ? '<small class="demo-note">有試玩版</small>' : '') + '<a class="button steam-link" href="https://store.steampowered.com/app/' + encodeURIComponent(game.appid) + '/" target="_blank" rel="noopener">前往 Steam</a></span>';
      var similarAction = similarGamesButtonHtml(game);
      var screenshotUrls = game.screenshots.slice(0, 12).map(safeUrl).filter(Boolean);
      screenshotUrls.forEach(function (url) { var preload = new Image(); preload.referrerPolicy = "no-referrer"; preload.src = url; });
      var points = game.core_points.map(function (point) { return pointHtml(point, game.appid); }).join("");
      var separatedLayout = portalSettings.detailLayout === "separated";
      var screenshotSection = separatedLayout ? separateScreenshotsHtml(screenshotUrls, title) : "";
      var progressParts = (currentPosition + 1) + " / " + navigationIds.length;
      var homeLabel = river || state.riverId ? "回到河道" : "回到搜尋";
      var sideHome = '<button type="button" class="detail-side-home" id="detailHome" title="' + homeLabel + '（Esc）" aria-label="' + homeLabel + '，快捷鍵 Esc">' + homeLabel + '</button>';
      var sidePrevious = '<button type="button" class="detail-side-nav side-prev"' + (previous ? ' data-open-game="' + escapeHtml(previous.appid) + '"' : ' disabled') + ' aria-label="上一款遊戲">上一款</button>';
      var sideProgress = river ? '<div class="detail-side-progress" aria-label="閱讀進度 ' + escapeHtml(progressParts) + '"><span class="progress-number">' + escapeHtml(String(currentPosition + 1)) + '</span><i class="progress-slash">/</i><span class="progress-number">' + escapeHtml(String(navigationIds.length)) + '</span></div>' : '';
      var sideNext = '<button type="button" class="detail-side-nav side-next"' + (next ? ' data-open-game="' + escapeHtml(next.appid) + '"' : ' disabled') + ' aria-label="下一款遊戲">下一款</button>';
      var sideFavoriteNext = '<button type="button" class="detail-side-favorite-next" data-favorite-next="' + escapeHtml(game.appid) + '"' + (next ? '' : ' disabled') + ' aria-label="收藏並下一款">收藏並下一款</button>';
      var hasImprovement = Boolean(String(game.improvement_essay || "").trim());
      var activeDetailTab = hasImprovement && detailEssayTab === "improvement" ? "improvement" : "player";
      var detailEssayHeading = activeDetailTab === "improvement" ? "💡 遊戲改進建議" : "✍ 玩家心得";
      var detailEssayBody = activeDetailTab === "improvement" ? game.improvement_essay : game.player_essay;
      var detailEssayImages = activeDetailTab === "player" && !separatedLayout ? screenshotUrls : [];
      var detailEssayPagerHtml = hasImprovement
        ? '<div class="essay-pager" role="navigation" aria-label="切換玩家心得與遊戲改進建議">' +
            '<button type="button" class="essay-pager-btn" data-detail-essay-page="player"' + (activeDetailTab === "player" ? ' disabled' : '') + ' aria-label="上一頁：玩家心得">◀ 玩家心得</button>' +
            '<span class="essay-pager-indicator" aria-live="polite">' + (activeDetailTab === "improvement" ? '2 / 2' : '1 / 2') + '</span>' +
            '<button type="button" class="essay-pager-btn" data-detail-essay-page="improvement"' + (activeDetailTab === "improvement" ? ' disabled' : '') + ' aria-label="下一頁：遊戲改進建議">改進建議 ▶</button>' +
          '</div>'
        : '';
      var detailEssayBottomPagerHtml = hasImprovement
        ? '<div class="essay-bottom-pager">' +
            (activeDetailTab === "player"
              ? '<button type="button" class="essay-bottom-flip" data-detail-essay-page="improvement" data-scroll-essay-top="1">下一頁：💡 閱讀遊戲改進建議 ▶</button>'
              : '<button type="button" class="essay-bottom-flip" data-detail-essay-page="player" data-scroll-essay-top="1">◀ 上一頁：✍ 回到玩家心得</button>') +
          '</div>'
        : '';
      el.detail.innerHTML = '<div class="detail-side-stack detail-side-left">' + sideHome + sidePrevious + '</div><div class="detail-side-stack detail-side-right">' + sideProgress + sideNext + sideFavoriteNext + '</div>' +
        '<article class="detail-card">' + imageHtml(game.header_image, "detail-banner", title + " 封面", "eager") + '<div class="detail-content"><div class="detail-title-row"><div><h1>《' + escapeHtml(title) + '》</h1>' + subtitle + '</div><div class="detail-actions">' + steamAction + similarAction + '<a class="button db-link" href="https://steamdb.info/app/' + encodeURIComponent(game.appid) + '/" target="_blank" rel="noopener">前往 SteamDB</a><button type="button" class="button star' + (favorite ? ' active' : '') + '" id="detailFavorite" aria-label="' + (favorite ? '取消收藏' : '加入收藏') + '" aria-pressed="' + String(favorite) + '" title="' + (favorite ? '取消收藏' : '加入收藏') + '">' + (favorite ? '★' : '☆') + '</button></div></div>' +
        '<div class="about-box"><p>' + escapeHtml(game.summary || "暫無摘要。") + '</p></div>' +
        (classification ? '<div class="classification" aria-label="標籤">' + classification + '</div>' : '') +
        '<div class="meta-grid"><div class="meta-item"><span class="meta-label">開發商</span><div class="company-links">' + developers + '</div></div><div class="meta-item"><span class="meta-label">發行商</span><div class="company-links">' + publishers + '</div></div><div class="meta-item"><span class="meta-label">發行日期</span><span class="meta-value">' + escapeHtml(game.release_date || "未知") + '</span></div><div class="meta-item"><span class="meta-label">目前價格／原價</span><div class="meta-value price-detail">' + salePriceHtml(game) + historicalLowNoteHtml(game) + '</div></div><div class="meta-item"><span class="meta-label">Steam 評價</span><span class="meta-value">' + review + '</span></div><div class="meta-item"><span class="meta-label">語言支援</span><span class="meta-value">' + language + '</span></div></div>' +
        screenshotSection +
        (points ? '<section class="detail-section"><h2>三大核心要點</h2><div class="selling-box"><ul>' + points + '</ul></div></section>' : '') +
        '<section class="detail-section" id="detailEssaySection"><div class="detail-section-head"><h2>' + detailEssayHeading + '</h2>' + detailEssayPagerHtml + '</div><div class="player-essay' + (activeDetailTab === "improvement" ? ' is-improvement' : '') + '">' + essayHtml(detailEssayBody, game.appid, detailEssayImages, title) + '</div>' + detailEssayBottomPagerHtml + '</section></div></article>';
      var home = document.getElementById("detailHome");
      if (home) home.addEventListener("click", closeDetail);
      var detailFavorite = document.getElementById("detailFavorite");
      if (detailFavorite) detailFavorite.addEventListener("click", function () { toggleFavorite(game.appid); });
    }

    function spoilerTextHtml(text, appid) {
      var value = String(text || "");
      if (!value.includes("||")) return escapeHtml(value);
      if (!pageSpoilersHidden) return escapeHtml(value.replace(/\|\|([\s\S]*?)\|\|/g, "$1"));
      var output = "";
      var lastIndex = 0;
      var pattern = /\|\|([\s\S]*?)\|\|/g;
      var match;
      while ((match = pattern.exec(value))) {
        output += escapeHtml(value.slice(lastIndex, match.index));
        output += '<span class="spoiler-mask" aria-label="劇透內容已隱藏">' + escapeHtml(match[1]) + '</span>';
        lastIndex = pattern.lastIndex;
      }
      return output + escapeHtml(value.slice(lastIndex));
    }

    function pointHtml(point, appid) {
      var text = String(point || "");
      var split = text.indexOf("：");
      if (split < 0) split = text.indexOf(":");
      if (split < 0) return '<li>' + spoilerTextHtml(text, appid) + '</li>';
      var label = text.slice(0, split + 1);
      var body = text.slice(split + 1);
      if (label.includes("||")) return '<li>' + spoilerTextHtml(text, appid) + '</li>';
      return '<li><strong>' + escapeHtml(label) + '</strong>' + spoilerTextHtml(body, appid) + '</li>';
    }

    function essayImageHtml(url, title, index) {
      var safe = safeUrl(url);
      if (!safe) return "";
      return '<figure class="essay-image"><a href="' + escapeHtml(safe) + '" target="_blank" rel="noopener"><img src="' + escapeHtml(safe) + '" alt="' + escapeHtml(String(title || "遊戲") + " 截圖 " + (index + 1)) + '" loading="eager" decoding="async" referrerpolicy="no-referrer"></a></figure>';
    }

    function separateScreenshotsHtml(imageUrls, title) {
      var images = (Array.isArray(imageUrls) ? imageUrls : []).map(function (url, index) {
        var safe = safeUrl(url);
        if (!safe) return "";
        return '<a href="' + escapeHtml(safe) + '" target="_blank" rel="noopener"><img src="' + escapeHtml(safe) + '" alt="' + escapeHtml(String(title || "遊戲") + " 截圖 " + (index + 1)) + '" loading="eager" decoding="async" referrerpolicy="no-referrer"></a>';
      }).join("");
      return images ? '<section class="detail-section separate-screenshots"><h2>遊戲截圖</h2><div class="separate-screenshot-strip">' + images + '</div></section>' : "";
    }

    function essayHtml(text, appid, imageUrls, title) {
      var lines = String(text || "").split(/\r?\n/);
      var blocks = [];
      var paragraph = [];
      function flush() {
        if (!paragraph.length) return;
        blocks.push({ kind: "paragraph", html: '<p>' + spoilerTextHtml(paragraph.join(" "), appid) + '</p>' });
        paragraph = [];
      }
      lines.forEach(function (line) {
        var trimmed = line.trim();
        if (!trimmed) { flush(); return; }
        if (trimmed.indexOf("## ") === 0) { flush(); blocks.push({ kind: "heading", html: '<h3>' + spoilerTextHtml(trimmed.slice(3), appid) + '</h3>' }); return; }
        paragraph.push(trimmed);
      });
      flush();
      if (!blocks.length) return '<p>暫無玩家心得。</p>';
      var paragraphIndexes = blocks.map(function (block, index) { return block.kind === "paragraph" ? index : -1; }).filter(function (index) { return index >= 0; });
      var insertionIndexes = new Set(paragraphIndexes.slice(0, -1));
      var images = (Array.isArray(imageUrls) ? imageUrls : []).slice(0, insertionIndexes.size);
      var imageIndex = 0;
      return blocks.map(function (block, blockIndex) {
        var image = insertionIndexes.has(blockIndex) && imageIndex < images.length ? essayImageHtml(images[imageIndex], title, imageIndex++) : "";
        return block.html + image;
      }).join("");
    }

    function languageFeatureNames(row) {
      var features = [];
      if (row.interface) features.push("介面");
      if (row.subtitles) features.push("字幕");
      if (row.full_audio) features.push("語音");
      return features;
    }

    function hasLanguageFeature(row) {
      return languageFeatureNames(row).length > 0;
    }

    function languageText(languages) {
      var supported = (Array.isArray(languages) ? languages : []).filter(function (row) {
        return (row.name === "繁體中文" || row.name === "簡體中文") && hasLanguageFeature(row);
      });
      if (!supported.length) return "無中文";
      var preferred = supported.find(function (row) { return row.name === "繁體中文"; }) || supported[0];
      return [preferred.name].concat(languageFeatureNames(preferred)).join(" ");
    }

    function languageHtml(languages) {
      var text = languageText(languages);
      return '<span class="' + (text === "無中文" ? "language-none" : "") + '">' + escapeHtml(text) + '</span>';
    }

    function updateManualSaleSyncButton() {
      if (!el) return;
      var label = saleSync.busy ? "更新中…" : "更新價格資料";
      if (el.manualSaleSyncButton) {
        el.manualSaleSyncButton.disabled = !!saleSync.busy;
        el.manualSaleSyncButton.textContent = label;
      }
      if (el.settingsManualSaleSyncButton) {
        el.settingsManualSaleSyncButton.disabled = !!saleSync.busy;
        el.settingsManualSaleSyncButton.textContent = label;
      }
      if (el.settingsSaleSyncSummary && el.saleSyncAge) el.settingsSaleSyncSummary.textContent = el.saleSyncAge.textContent;
    }

    function updateSaleSyncAge() {
      if (!el || !el.saleSyncAge) return;
      if (priceSnapshot.status === "loading") {
        el.saleSyncAge.textContent = "正在讀取中央價格";
        return;
      }
      if (priceSnapshot.status === "stale") {
        el.saleSyncAge.textContent = "中央價格已超過 12 小時，顯示最後一次有效快取";
        return;
      }
      if (priceSnapshot.status === "unavailable") {
        el.saleSyncAge.textContent = "中央價格暫時無法使用，顯示最後一次有效快取";
        return;
      }
      if (priceSnapshot.status === "fresh" && priceSnapshot.generatedAt) {
        var snapshotSeconds = Math.max(0, Math.floor((Date.now() - priceSnapshot.generatedAt) / 1000));
        var snapshotHours = Math.floor(snapshotSeconds / 3600);
        var snapshotMinutes = Math.floor(snapshotSeconds % 3600 / 60);
        var snapshotRemainder = snapshotSeconds % 60;
        el.saleSyncAge.textContent = "中央價格 " + snapshotHours + "小時 " + snapshotMinutes + "分 " + snapshotRemainder + "秒前";
        return;
      }
      if (!saleSync.lastRunAt) {
        el.saleSyncAge.textContent = "尚未同步";
        return;
      }
      var seconds = Math.max(0, Math.floor((Date.now() - saleSync.lastRunAt) / 1000));
      var hours = Math.floor(seconds / 3600);
      var minutes = Math.floor(seconds % 3600 / 60);
      var remainder = seconds % 60;
      el.saleSyncAge.textContent = "上次同步 " + hours + "小時 " + minutes + "分 " + remainder + "秒前";
    }

    async function runManualSaleSync() {
      if (saleSync.busy) return;
      saleSync.busy = true;
      updateManualSaleSyncButton();
      priceSnapshot = { status: "loading", generatedAt: 0, itemCount: 0, lastError: "" };
      updateSaleSyncAge();
      updateManualSaleSyncButton();
      var result = await loadPriceSnapshot();
      applyPriceSnapshot(result);
      saleSync.busy = false;
      updateManualSaleSyncButton();
      updateSaleSyncAge();
      render();
    }

    function rerenderDetailAtCurrentScroll() {
      var scrollTop = window.scrollY;
      render();
      window.requestAnimationFrame(function () { window.scrollTo(0, scrollTop); });
    }

    function togglePageSpoilers() {
      if (!state.detailId) return;
      pageSpoilersHidden = !pageSpoilersHidden;
      rerenderDetailAtCurrentScroll();
      showPortalToast(pageSpoilersHidden ? "本頁負評／劇透已隱藏" : "本頁負評／劇透已顯示");
    }

    function toggleMobilePreview() {
      mobilePreview = !mobilePreview;
      document.body.classList.toggle("mobile-preview", mobilePreview);
      syncMobileLayoutClass();
      syncUrl(true);
      render();
      showPortalToast(mobilePreview ? "已切換手機版預覽（M）" : "已切回桌面版（M）");
    }

    function toggleDetailLayout() {
      portalSettings.detailLayout = portalSettings.detailLayout === "separated" ? "interleaved" : "separated";
      savePortalSettings();
      if (state.detailId) rerenderDetailAtCurrentScroll(); else render();
      renderSettingsPanel();
      showPortalToast(portalSettings.detailLayout === "separated" ? "已切換為圖文分開" : "已切換為圖文交錯");
    }

    function toggleFavorite(id) {
      id = String(id);
      if (favorites.has(id)) favorites.delete(id); else favorites.add(id);
      syncFavoriteRiver();
      saveRivers();
      reconcileDynamicRivers();
      render();
    }

    function favoriteAndNext(id) {
      id = String(id || "");
      if (!id || !gameMap[id]) return;
      var river = activeRiver();
      var navigationIds = river ? riverIdsForCurrentView(river, id) : lastResults.map(function (game) { return game.appid; });
      var position = navigationIds.indexOf(id);
      var nextId = position >= 0 ? navigationIds[position + 1] : "";
      if (!nextId || !gameMap[nextId]) return;
      if (!favorites.has(id)) {
        favorites.add(id);
        syncFavoriteRiver();
        saveRivers();
        reconcileDynamicRivers();
      }
      openDetail(nextId);
    }

    function openDetail(id) {
      id = String(id);
      if (!gameMap[id] || !gameAllowedBySettings(gameMap[id])) return;
      if (state.detailId !== id) {
        pageSpoilersHidden = portalSettings.hideNegative;
        detailEssayTab = "player";
      }
      if (!lastResults.length || !lastResults.some(function (game) { return game.appid === id; })) lastResults = getResults();
      var previousDetailId = state.detailId;
      var river = activeRiver();
      if (river && riverPosition(river, id) >= 0) updateRiverPosition(id);
      else if (!river && previousDetailId && previousDetailId !== id && hasSearchRiverCondition()) ensureRiverForState(lastResults, id);
      state.detailId = id;
      syncUrl(false);
      render();
      jumpToTop();
    }

    function showScreenshotHoverPreview(link) {
      if (!el.screenshotHoverPreview || !el.screenshotHoverPreviewImage || !link || isMobileLayout()) return;
      var thumb = link.querySelector("img");
      var url = safeUrl(link.getAttribute("href") || (thumb && thumb.getAttribute("src")));
      if (!url) return;
      if (el.screenshotHoverPreviewImage.getAttribute("src") !== url) {
        el.screenshotHoverPreviewImage.src = url;
      }
      el.screenshotHoverPreviewImage.alt = thumb ? String(thumb.getAttribute("alt") || "") : "";
      el.screenshotHoverPreview.hidden = false;
    }

    function hideScreenshotHoverPreview() {
      if (!el.screenshotHoverPreview || el.screenshotHoverPreview.hidden) return;
      el.screenshotHoverPreview.hidden = true;
    }

    function closeDetail() {
      hideScreenshotHoverPreview();
      var currentRiver = activeRiver();
      var leavingId = state.detailId;
      if (currentRiver && leavingId) {
        var currentIds = riverIdsForCurrentView(currentRiver, leavingId);
        var currentIndex = currentIds.indexOf(leavingId);
        if (currentIndex >= 0) {
          riverVisibleCount = Math.max(riverVisibleCount, Math.min(currentIds.length, Math.ceil((currentIndex + 1) / loadBatchSize) * loadBatchSize));
        }
      }
      state.detailId = "";
      detailEssayTab = "player";
      syncUrl(false);
      render();
      if (currentRiver && leavingId) centerRiverGame(leavingId); else window.scrollTo({ top: 0, behavior: "smooth" });
    }

    function render() {
      hideScreenshotHoverPreview();
      document.body.classList.toggle("detail-mode", !!(state.detailId && gameMap[state.detailId]));
      document.body.classList.toggle("detail-layout-separated", portalSettings.detailLayout === "separated");
      if (state.detailId && gameMap[state.detailId]) {
        el.browse.hidden = true;
        el.detail.hidden = false;
        lastResults = getResults();
        var detailGame = gameMap[state.detailId];
        if (detailGame.detailStatus === "ready") {
          renderDetail(detailGame);
        } else {
          renderDetailStatus(detailGame);
          if (detailGame.detailStatus === "idle") loadGameDetail(detailGame, false).catch(function () {});
        }
      } else {
        if (state.detailId) {
          state.detailId = "";
      detailEssayTab = "player";
          syncUrl(true);
        }
        el.browse.hidden = false;
        el.detail.hidden = true;
        renderResults();
      }
      syncFormControls();
      updateStorageNote();
    }

    function syncFormControls() {
      el.searchInput.value = state.q;
      if (el.mobileSearchInput) el.mobileSearchInput.value = state.q;
      updateSortOptionLabel();
      el.sort.value = normalizeSort(state.sort, "relevance");
      if (el.mobileSort) el.mobileSort.value = normalizeSort(state.sort, "relevance");
      el.rating.value = String(sliderIndexForValue(state.rating, RATING_STEPS));
      el.minPrice.value = state.minPrice;
      el.maxPrice.value = state.maxPrice;
      syncPriceSlidersFromValues(state.minPrice, state.maxPrice);
      el.saleOnlyFilter.checked = !!state.saleOnly;
      el.minDiscount.value = state.minDiscount;
      el.maxDiscount.value = state.maxDiscount;
      syncDiscountSlidersFromValues(state.minDiscount, state.maxDiscount);
      el.minYear.value = state.minYear;
      el.maxYear.value = state.maxYear;
      el.language.value = state.language;
      el.demoFilter.checked = state.demoOnly;
      Array.from(el.priceChoices.querySelectorAll("[data-price]")).forEach(function (button) { button.classList.toggle("active", button.getAttribute("data-price") === state.price); });
      if (el.topicModeChoices) {
        var activeTopicMode = normalizeTopicMode(state.topicMode);
        Array.from(el.topicModeChoices.querySelectorAll("[data-topic-mode]")).forEach(function (button) {
          var active = button.getAttribute("data-topic-mode") === activeTopicMode;
          button.classList.toggle("active", active);
          button.setAttribute("aria-pressed", String(active));
        });
      }
      updateRangeLabels();
      renderOptionLists();
    }

    function updateSortOptionLabel() {
      if (!el || !el.sort) return;
      var riverOption = el.sort.querySelector('option[value="river"]');
      if (!riverOption) return;
      var current = activeRiver();
      var listActive = !!(current && isListRiver(current));
      riverOption.textContent = current && current.id === "explore" ? "探索河道順序" : listActive ? "加入順序" : "河道記錄順序";
      var reverseOption = el.sort.querySelector('option[value="river_reverse"]');
      if (reverseOption) {
        reverseOption.textContent = listActive ? "加入順序（反向）" : "河道順序（反向）";
        reverseOption.disabled = !listActive;
      }
      if (el.mobileSort) {
        var mobileRiverOption = el.mobileSort.querySelector('option[value="river"]');
        if (mobileRiverOption) mobileRiverOption.textContent = riverOption.textContent;
        var mobileReverseOption = el.mobileSort.querySelector('option[value="river_reverse"]');
        if (mobileReverseOption) {
          mobileReverseOption.textContent = listActive ? "加入順序（反向）" : "河道順序（反向）";
          mobileReverseOption.disabled = !listActive;
        }
      }
    }

    function sliderIndexForValue(value, steps) {
      var numeric = Number(value);
      if (!Number.isFinite(numeric) || numeric <= 0) return 0;
      var nearest = 0;
      steps.forEach(function (step, index) {
        if (Math.abs(step - numeric) < Math.abs(steps[nearest] - numeric)) nearest = index;
      });
      return nearest;
    }

    function priceSliderIndexForMin(value) {
      var normalized = normalizeMinPrice(value);
      if (normalized === "") return 0;
      var numeric = Number(normalized);
      var maxFiniteIndex = PRICE_SLIDER_MAX_INDEX - 1;
      if (numeric >= PRICE_SLIDER_STEPS[maxFiniteIndex]) return maxFiniteIndex;
      var nearest = 1;
      for (var index = 1; index <= maxFiniteIndex; index++) {
        if (Math.abs(PRICE_SLIDER_STEPS[index] - numeric) < Math.abs(PRICE_SLIDER_STEPS[nearest] - numeric)) nearest = index;
      }
      return nearest;
    }

    function priceSliderIndexForMax(value) {
      var normalized = normalizeMaxPrice(value);
      if (normalized === "") return PRICE_SLIDER_MAX_INDEX;
      var numeric = Number(normalized);
      if (numeric <= 0) return 0;
      var maxFiniteIndex = PRICE_SLIDER_MAX_INDEX - 1;
      if (numeric >= PRICE_SLIDER_STEPS[maxFiniteIndex]) return maxFiniteIndex;
      var nearest = 0;
      for (var index = 0; index <= maxFiniteIndex; index++) {
        if (Math.abs(PRICE_SLIDER_STEPS[index] - numeric) < Math.abs(PRICE_SLIDER_STEPS[nearest] - numeric)) nearest = index;
      }
      return nearest;
    }

    function updateDualRangeFill(fillElement, minSlider, maxSlider, minValue, maxValue, maxBound) {
      var safeMax = Math.max(1, Number(maxBound) || 1);
      var low = Math.max(0, Math.min(safeMax, Number(minValue) || 0));
      var high = Math.max(low, Math.min(safeMax, Number(maxValue) || 0));
      if (fillElement) {
        fillElement.style.left = (low / safeMax * 100) + "%";
        fillElement.style.right = ((safeMax - high) / safeMax * 100) + "%";
      }
      if (minSlider && maxSlider) {
        minSlider.style.zIndex = low >= safeMax - 1 ? "4" : "3";
        maxSlider.style.zIndex = high <= 1 ? "4" : "3";
      }
    }

    function syncPriceSlidersFromValues(minValue, maxValue) {
      var minIndex = priceSliderIndexForMin(minValue);
      var maxIndex = priceSliderIndexForMax(maxValue);
      if (minIndex > maxIndex) minIndex = Math.min(maxIndex, PRICE_SLIDER_MAX_INDEX - 1);
      if (el.minPriceSlider) el.minPriceSlider.value = String(minIndex);
      if (el.maxPriceSlider) el.maxPriceSlider.value = String(maxIndex);
      updateDualRangeFill(el.priceRangeFill, el.minPriceSlider, el.maxPriceSlider, minIndex, maxIndex, PRICE_SLIDER_MAX_INDEX);
    }

    function syncDiscountSlidersFromValues(minValue, maxValue) {
      var normalizedMin = normalizeMinDiscount(minValue);
      var normalizedMax = normalizeMaxDiscount(maxValue);
      var minNum = normalizedMin === "" ? 0 : Number(normalizedMin);
      var maxNum = normalizedMax === "" ? DISCOUNT_SLIDER_MAX : Number(normalizedMax);
      if (minNum > maxNum) minNum = maxNum;
      if (el.minDiscountSlider) el.minDiscountSlider.value = String(minNum);
      if (el.maxDiscountSlider) el.maxDiscountSlider.value = String(maxNum);
      updateDualRangeFill(el.discountRangeFill, el.minDiscountSlider, el.maxDiscountSlider, minNum, maxNum, DISCOUNT_SLIDER_MAX);
    }

    function priceRangeText(minValue, maxValue) {
      var pair = normalizePricePair(minValue, maxValue);
      if (pair.minPrice !== "" && pair.maxPrice !== "") return "NT$ " + formatNumber(pair.minPrice) + " – " + formatNumber(pair.maxPrice);
      if (pair.minPrice !== "") return "NT$ " + formatNumber(pair.minPrice) + " 以上";
      if (pair.maxPrice !== "") return "NT$ " + formatNumber(pair.maxPrice) + " 以下";
      return "不限";
    }

    function discountRangeText(minValue, maxValue) {
      var pair = normalizeDiscountPair(minValue, maxValue);
      if (pair.minDiscount !== "" && pair.maxDiscount !== "") return pair.minDiscount + "% – " + pair.maxDiscount + "% OFF";
      if (pair.minDiscount !== "") return pair.minDiscount + "% OFF 以上";
      if (pair.maxDiscount !== "") return pair.maxDiscount === "0" ? "未特價（0% OFF）" : pair.maxDiscount + "% OFF 以下";
      return "不限";
    }

    function updateRangeLabels() {
      var ratingIndex = Math.max(0, Math.min(RATING_STEPS.length - 1, Number(el.rating.value) || 0));
      if (el.priceRangeValue) el.priceRangeValue.textContent = priceRangeText(el.minPrice.value, el.maxPrice.value);
      if (el.saleDiscountValue) el.saleDiscountValue.textContent = discountRangeText(el.minDiscount.value, el.maxDiscount.value);
      el.ratingValue.textContent = RATING_STEPS[ratingIndex] ? RATING_STEPS[ratingIndex] + "% 以上" : "不限";
    }

    function handlePriceSliderInput(changedSide) {
      var minIndex = Math.max(0, Math.min(PRICE_SLIDER_MAX_INDEX - 1, Number(el.minPriceSlider.value) || 0));
      var maxIndex = Math.max(0, Math.min(PRICE_SLIDER_MAX_INDEX, Number(el.maxPriceSlider.value) || 0));
      if (changedSide === "min" && minIndex > maxIndex) minIndex = Math.min(maxIndex, PRICE_SLIDER_MAX_INDEX - 1);
      if (changedSide === "max" && maxIndex < minIndex) maxIndex = minIndex;
      el.minPriceSlider.value = String(minIndex);
      el.maxPriceSlider.value = String(maxIndex);
      el.minPrice.value = minIndex === 0 ? "" : String(PRICE_SLIDER_STEPS[minIndex]);
      el.maxPrice.value = maxIndex === PRICE_SLIDER_MAX_INDEX ? "" : String(PRICE_SLIDER_STEPS[maxIndex]);
      updateDualRangeFill(el.priceRangeFill, el.minPriceSlider, el.maxPriceSlider, minIndex, maxIndex, PRICE_SLIDER_MAX_INDEX);
      updateRangeLabels();
    }

    function handleDiscountSliderInput(changedSide) {
      var minNum = Math.max(0, Math.min(DISCOUNT_SLIDER_MAX, Number(el.minDiscountSlider.value) || 0));
      var maxNum = Math.max(0, Math.min(DISCOUNT_SLIDER_MAX, Number(el.maxDiscountSlider.value) || 0));
      if (changedSide === "min" && minNum > maxNum) minNum = maxNum;
      if (changedSide === "max" && maxNum < minNum) maxNum = minNum;
      el.minDiscountSlider.value = String(minNum);
      el.maxDiscountSlider.value = String(maxNum);
      el.minDiscount.value = minNum <= 0 ? "" : String(minNum);
      el.maxDiscount.value = maxNum >= DISCOUNT_SLIDER_MAX ? "" : String(maxNum);
      updateDualRangeFill(el.discountRangeFill, el.minDiscountSlider, el.maxDiscountSlider, minNum, maxNum, DISCOUNT_SLIDER_MAX);
      updateRangeLabels();
    }

    function applyRangeFilters() {
      var pricePair = normalizePricePair(el.minPrice.value, el.maxPrice.value);
      var discountPair = normalizeDiscountPair(el.minDiscount.value, el.maxDiscount.value);
      var rating = RATING_STEPS[Math.max(0, Math.min(RATING_STEPS.length - 1, Number(el.rating.value) || 0))] || 0;
      state.minPrice = pricePair.minPrice;
      state.maxPrice = pricePair.maxPrice;
      state.saleOnly = !!el.saleOnlyFilter.checked;
      state.minDiscount = discountPair.minDiscount;
      state.maxDiscount = discountPair.maxDiscount;
      state.rating = rating ? String(rating) : "0";
      el.minPrice.value = state.minPrice;
      el.maxPrice.value = state.maxPrice;
      el.minDiscount.value = state.minDiscount;
      el.maxDiscount.value = state.maxDiscount;
      syncPriceSlidersFromValues(state.minPrice, state.maxPrice);
      syncDiscountSlidersFromValues(state.minDiscount, state.maxDiscount);
      updateRangeLabels();
      refreshSearch();
    }

    function rememberActiveRiverFilters() {
      var current = activeRiver();
      if (!current || isListRiver(current)) return;
      var nextFilters = snapshotFilters();
      if (current.id === "explore") return;
      if (JSON.stringify(current.filters) === JSON.stringify(nextFilters)) return;
      var currentId = current.position === null ? "" : (current.ids[current.position] || "");
      var oldFilters = normalizeRiverFilters(current.filters || {});
      var oldFilterContext = buildFilterContext(oldFilters);
      var nextFilterContext = buildFilterContext(nextFilters);
      var oldVisible = current.ids.filter(function (id) {
        return !!gameMap[id] && gameMatchesFilters(gameMap[id], oldFilters, oldFilterContext);
      });
      var oldVisibleSet = new Set(oldVisible);
      var added = current.ids.filter(function (id) {
        return !oldVisibleSet.has(id) && !!gameMap[id] && gameMatchesFilters(gameMap[id], nextFilters, nextFilterContext);
      });
      if (added.length) {
        var leading = oldVisible.concat(added);
        var leadingSet = new Set(leading);
        current.ids = leading.concat(current.ids.filter(function (id) { return !leadingSet.has(id); }));
      }
      if (currentId) current.position = Math.max(0, current.ids.indexOf(currentId));
      current.title = riverTitle(nextFilters);
      current.filters = nextFilters;
      current.config = { source: current.config && current.config.source || "query", filters: nextFilters, sourceAppId: current.config && current.config.sourceAppId || "" };
      current.updatedAt = Date.now();
      saveRivers();
    }

    function beginFilterChange(searchLike) {
      var current = activeRiver();
      if (searchLike && current) {
        pendingRiverSourceIds = current.ids.slice();
        state.riverId = "";
        if (state.sort === "river") state.sort = "relevance";
      } else if (searchLike) {
        pendingRiverSourceIds = Array.isArray(pendingRiverSourceIds) ? pendingRiverSourceIds.slice() : null;
      } else if (!current && state.sort === "river") {
        state.sort = "relevance";
      } else if (current) {
        pendingRiverSourceIds = null;
      }
      if (searchLike) pendingSearch = null;
      state.detailId = "";
      detailEssayTab = "player";
      riverVisibleCount = loadBatchSize;
    }

    function clearFilters() {
      state.q = "";
      state.topics.clear();
      state.topicMode = "any";
      state.authors.clear();
      state.price = "all";
      state.minPrice = "";
      state.maxPrice = "";
      state.saleOnly = false;
      state.minDiscount = "";
      state.maxDiscount = "";
      state.rating = "0";
      state.minYear = "";
      state.maxYear = "";
      state.language = "all";
      state.demoOnly = false;
      state.sort = "river";
      el.topicSearch.value = "";
      state.riverId = "explore";
      state.detailId = "";
      detailEssayTab = "player";
      pendingSearch = null;
      pendingRiverSourceIds = null;
      riverVisibleCount = loadBatchSize;
      rememberActiveRiverFilters();
      syncUrl(true);
      render();
    }

    function closeFilters() {
      el.filters.classList.remove("open");
      el.backdrop.hidden = true;
      if (el.mobileHub) el.mobileHub.setAttribute("aria-expanded", "false");
    }

    function openFilters() {
      el.filters.classList.add("open");
      el.backdrop.hidden = false;
      if (el.mobileHub) el.mobileHub.setAttribute("aria-expanded", "true");
    }

    function debounce(callback, delay) {
      var timer;
      return function () {
        var args = arguments;
        clearTimeout(timer);
        timer = setTimeout(function () { callback.apply(null, args); }, delay);
      };
    }

    function refreshSearch(searchLike) {
      beginFilterChange(!!searchLike);
      if (searchLike && !hasSearchRiverCondition() && !activeRiver()) {
        state.riverId = "explore";
        state.sort = "river";
        pendingRiverSourceIds = null;
      }
      rememberActiveRiverFilters();
      syncUrl(true);
      render();
    }

    function refreshSearchQuery() {
      refreshSearch(true);
    }

    function hasSearchFilters() {
      return !!(state.q || state.topics.size || state.authors.size || state.price !== "all" || state.minPrice !== "" || state.maxPrice !== "" || state.saleOnly || state.minDiscount !== "" || state.maxDiscount !== "" || state.rating !== "0" || state.minYear || state.maxYear || state.language !== "all" || state.demoOnly);
    }

    function changeTopicMode(mode) {
      var nextMode = normalizeTopicMode(mode);
      if (nextMode === normalizeTopicMode(state.topicMode)) return;
      state.topicMode = nextMode;
      if (!state.topics.size) {
        syncFormControls();
        return;
      }
      var current = activeRiver();
      if (current && current.kind === "search" && (!current.config || current.config.source !== "similar")) {
        pendingRiverSourceIds = null;
        state.riverId = "";
      }
      refreshSearch(true);
    }

    function removeActiveFilter(type, value) {
      if (type === "query") state.q = "";
      else if (type === "topic") state.topics.delete(value);
      else if (type === "topicMode") { changeTopicMode("any"); return; }
      else if (type === "author") state.authors.delete(value);
      else if (type === "price") state.price = "all";
      else if (type === "sale") { state.saleOnly = false; state.minDiscount = ""; state.maxDiscount = ""; }
      else if (type === "rating") state.rating = "0";
      else if (type === "language") state.language = "all";
      else if (type === "demo") state.demoOnly = false;
      else if (type === "priceRange") { state.minPrice = ""; state.maxPrice = ""; }
      else if (type === "yearRange") { state.minYear = ""; state.maxYear = ""; }
      refreshSearch(type === "query" || type === "topic" || type === "author");
    }

    function applyQuickFilter(type, value) {
      if (type === "topic") state.topics.add(value);
      else if (type === "author") state.authors.add(value);
      refreshSearch(type === "topic" || type === "author");
    }

    el.searchForm.addEventListener("submit", function (event) { event.preventDefault(); state.q = el.searchInput.value.trim(); refreshSearchQuery(); });
    el.searchInput.addEventListener("input", debounce(function () { state.q = el.searchInput.value.trim(); refreshSearchQuery(); }, 120));
    el.settingsButton.addEventListener("click", openSettings);
    el.mobileSearchForm.addEventListener("submit", function (event) { event.preventDefault(); state.q = el.mobileSearchInput.value.trim(); refreshSearchQuery(); closeFilters(); });
    el.mobileSearchInput.addEventListener("input", debounce(function () { state.q = el.mobileSearchInput.value.trim(); refreshSearchQuery(); }, 120));
    el.mobileSettings.addEventListener("click", function () { closeFilters(); openSettings(); });
    el.settingsClose.addEventListener("click", closeSettings);
    el.settingsBackdrop.addEventListener("click", function (event) { if (event.target === el.settingsBackdrop) closeSettings(); });
    el.settingsTabs.addEventListener("click", function (event) {
      var button = event.target.closest("[data-settings-page]");
      if (button) setSettingsPage(button.getAttribute("data-settings-page"));
    });
    el.settingsBackdrop.addEventListener("change", function (event) {
      var target = event.target;
      if (target.name === "settingsNameMode") {
        portalSettings.displayTraditionalNames = target.value === "traditional";
        savePortalSettings();
        render();
        renderSettingsPanel();
      } else if (target.name === "settingsDetailLayout") {
        portalSettings.detailLayout = target.value === "separated" ? "separated" : "interleaved";
        savePortalSettings();
        if (state.detailId) rerenderDetailAtCurrentScroll(); else render();
        renderSettingsPanel();
      } else if (target.name === "settingsExploreSort") {
        portalSettings.exploreSort = normalizeExploreSort(target.value);
        savePortalSettings();
        prepareExploreRiver(state.detailId);
        render();
        renderSettingsPanel();
      } else if (target === el.settingsHideSpoilers) {
        portalSettings.hideNegative = target.checked;
        pageSpoilersHidden = portalSettings.hideNegative;
        savePortalSettings();
        if (state.detailId) rerenderDetailAtCurrentScroll();
      } else if (target === el.settingsAdultEnabled) {
        portalSettings.adultEnabled = target.checked;
        savePortalSettings();
        settingsVisibilityChanged(target.checked ? "成人內容已顯示" : "成人內容已隱藏");
      }
    });
    el.settingsCaptureExplore.addEventListener("click", captureExploreDefaults);
    el.settingsClearExplore.addEventListener("click", clearExploreDefaults);
    el.settingsBlacklistAdd.addEventListener("click", function () { addBlacklistTag(el.settingsBlacklistSelect.value); });
    el.settingsBlacklistList.addEventListener("click", function (event) {
      var button = event.target.closest("[data-remove-blacklist]");
      if (button) removeBlacklistTag(button.getAttribute("data-remove-blacklist"));
    });
    el.settingsClearRead.addEventListener("click", function () { el.settingsClearReadConfirm.hidden = false; });
    el.settingsClearReadCancel.addEventListener("click", function () { el.settingsClearReadConfirm.hidden = true; });
    el.settingsClearReadApply.addEventListener("click", clearReadHistory);
    el.settingsListSelect.addEventListener("change", function () {
      settingsSelectedListId = el.settingsListSelect.value;
      settingsListItemQuery = "";
      settingsListVisibleCount = LIST_EDITOR_PAGE_SIZE;
      renderListManager();
    });
    el.settingsListItemSearch.addEventListener("input", function () {
      settingsListItemQuery = el.settingsListItemSearch.value || "";
      settingsListVisibleCount = LIST_EDITOR_PAGE_SIZE;
      renderListManager();
    });
    el.settingsCreateList.addEventListener("click", openCreateListDialog);
    el.createListConfirm.addEventListener("click", createList);
    el.createListCancel.addEventListener("click", closeCreateListDialog);
    el.createListCancelButton.addEventListener("click", closeCreateListDialog);
    el.settingsSaveList.addEventListener("click", saveSelectedListSettings);
    el.settingsDeleteList.addEventListener("click", deleteSelectedList);
    el.settingsImportList.addEventListener("click", previewTextListImport);
    el.settingsApplyListImport.addEventListener("click", applyTextListImport);
    el.settingsListItems.addEventListener("click", function (event) {
      var loadMore = event.target.closest("[data-list-load-more]");
      if (loadMore) {
        settingsListVisibleCount += LIST_EDITOR_PAGE_SIZE;
        renderListManager();
        return;
      }
      var up = event.target.closest("[data-list-move-up]");
      if (up) { moveSelectedListItem(up.getAttribute("data-list-move-up"), -1); return; }
      var down = event.target.closest("[data-list-move-down]");
      if (down) { moveSelectedListItem(down.getAttribute("data-list-move-down"), 1); return; }
      var copy = event.target.closest("[data-list-copy-item]");
      if (copy && !copy.disabled) { copyOrMoveSelectedListItem(copy.getAttribute("data-list-copy-item"), false); return; }
      var move = event.target.closest("[data-list-move-item]");
      if (move && !move.disabled) { copyOrMoveSelectedListItem(move.getAttribute("data-list-move-item"), true); return; }
      var remove = event.target.closest("[data-list-remove-item]");
      if (remove) { removeSelectedListItem(remove.getAttribute("data-list-remove-item")); }
    });
    el.settingsPreviewOwnedMhtml.addEventListener("click", function () { previewOwnedMhtmlText(el.settingsOwnedMhtmlText.value); });
    el.settingsApplyOwnedMhtml.addEventListener("click", applyOwnedMhtmlImport);
    el.settingsSteamId64.addEventListener("input", updateWishlistApiLink);
    el.settingsBuildWishlistUrl.addEventListener("click", function () {
      updateWishlistApiLink();
      if (!settingsOwnedImportSteamId) setManualImportStatus("請先輸入有效的 SteamID64", true);
    });
    el.settingsImportWishlistJson.addEventListener("click", previewWishlistJsonText);
    el.settingsApplyWishlistJson.addEventListener("click", applyWishlistJsonImport);
    bindImportSource(el.settingsListImportDrop, el.settingsListImportFile, el.settingsListImportText, previewTextListImport, function () {
      el.settingsListImportStatus.textContent = "無法讀取文字清單檔案";
    });
    bindImportSource(el.settingsOwnedMhtmlDrop, el.settingsOwnedMhtml, el.settingsOwnedMhtmlText, previewOwnedMhtmlText, function () {
      setManualImportStatus("無法讀取 MHTML 檔案", true);
    });
    bindImportSource(el.settingsWishlistDrop, el.settingsWishlistFile, el.settingsWishlistJson, previewWishlistJsonText, function () {
      setManualImportStatus("無法讀取願望清單 JSON 檔案", true);
    });
    function changeSort(value) {
      var current = activeRiver();
      beginFilterChange(false);
      var nextSort = normalizeSort(value, "relevance");
      var listActive = !!(current && isListRiver(current));
      if (nextSort === "river_reverse" && !listActive) nextSort = "river";
      state.sort = nextSort;
      if (listActive) {
        current.listSort = normalizeListSort(nextSort);
        current.updatedAt = Date.now();
        saveRivers();
      } else if (state.sort === "river") {
        if (hasSearchFilters()) state.sort = "relevance";
        else state.riverId = "explore";
      }
      rememberActiveRiverFilters();
      syncUrl(true);
      render();
    }
    el.sort.addEventListener("change", function () { changeSort(el.sort.value); });
    if (el.mobileSort) el.mobileSort.addEventListener("change", function () { changeSort(el.mobileSort.value); });
    el.manualSaleSyncButton.addEventListener("click", runManualSaleSync);
    el.settingsManualSaleSyncButton.addEventListener("click", runManualSaleSync);
    el.settingsRemotePublish.addEventListener("click", publishRemoteSync);
    el.settingsRemoteLoad.addEventListener("click", function () { loadRemoteSync("", false); });
    el.settingsRemoteCopy.addEventListener("click", copyRemoteSyncUrl);
    el.settingsRemoteRollback.addEventListener("click", rollbackRemoteSync);
    el.exportVisibleListButton.addEventListener("click", exportVisibleGameList);
    el.exportStateButton.addEventListener("click", exportPortalState);
    el.importStateButton.addEventListener("click", function () {
      var rawText = String(el.settingsStateImportText.value || "").trim();
      if (rawText) previewPortalState(rawText); else el.importStateFile.click();
    });
    el.settingsApplyStateImport.addEventListener("click", applyPortalStatePreview);
    bindImportSource(el.settingsStateImportDrop, el.importStateFile, el.settingsStateImportText, previewPortalState, function () {
      setBackupStatus("預覽失敗；無法讀取備份檔案", true);
    });
    el.language.addEventListener("change", function () { state.language = el.language.value; refreshSearch(); });
    [el.minYear, el.maxYear].forEach(function (input) {
      input.addEventListener("change", function () {
        state.minYear = el.minYear.value;
        state.maxYear = el.maxYear.value;
        refreshSearch();
      });
    });
    el.rating.addEventListener("input", updateRangeLabels);
    el.rating.addEventListener("change", applyRangeFilters);
    if (el.minPriceSlider) {
      el.minPriceSlider.addEventListener("input", function () { handlePriceSliderInput("min"); });
      el.minPriceSlider.addEventListener("change", applyRangeFilters);
    }
    if (el.maxPriceSlider) {
      el.maxPriceSlider.addEventListener("input", function () { handlePriceSliderInput("max"); });
      el.maxPriceSlider.addEventListener("change", applyRangeFilters);
    }
    [el.minPrice, el.maxPrice].forEach(function (input) {
      input.addEventListener("input", function () {
        syncPriceSlidersFromValues(el.minPrice.value, el.maxPrice.value);
        updateRangeLabels();
      });
      input.addEventListener("change", applyRangeFilters);
      input.addEventListener("keydown", function (event) {
        if (event.key === "Enter") { event.preventDefault(); applyRangeFilters(); }
      });
    });
    if (el.minDiscountSlider) {
      el.minDiscountSlider.addEventListener("input", function () { handleDiscountSliderInput("min"); });
      el.minDiscountSlider.addEventListener("change", applyRangeFilters);
    }
    if (el.maxDiscountSlider) {
      el.maxDiscountSlider.addEventListener("input", function () { handleDiscountSliderInput("max"); });
      el.maxDiscountSlider.addEventListener("change", applyRangeFilters);
    }
    [el.minDiscount, el.maxDiscount].forEach(function (input) {
      input.addEventListener("input", function () {
        syncDiscountSlidersFromValues(el.minDiscount.value, el.maxDiscount.value);
        updateRangeLabels();
      });
      input.addEventListener("change", applyRangeFilters);
      input.addEventListener("keydown", function (event) {
        if (event.key === "Enter") { event.preventDefault(); applyRangeFilters(); }
      });
    });
    el.saleOnlyFilter.addEventListener("change", applyRangeFilters);
    el.priceChoices.addEventListener("click", function (event) {
      var button = event.target.closest("[data-price]");
      if (!button) return;
      state.price = button.getAttribute("data-price");
      refreshSearch();
    });
    if (el.topicModeChoices) {
      el.topicModeChoices.addEventListener("click", function (event) {
        var button = event.target.closest("[data-topic-mode]");
        if (!button) return;
        changeTopicMode(button.getAttribute("data-topic-mode"));
      });
    }
    el.topicSearch.addEventListener("input", renderOptionLists);
    el.topicOptions.addEventListener("change", filterCheckboxChanged);
    function filterCheckboxChanged(event) {
      var input = event.target;
      if (!input.matches("[data-filter-type]")) return;
      var set = state.topics;
      var value = input.getAttribute("data-filter-value");
      if (input.checked) set.add(value); else set.delete(value);
      refreshSearch(true);
    }
    el.demoFilter.addEventListener("change", function () { state.demoOnly = el.demoFilter.checked; refreshSearch(); });
    el.activeFilters.addEventListener("click", function (event) {
      var button = event.target.closest("[data-remove-type]");
      if (!button) return;
      event.preventDefault();
      removeActiveFilter(button.getAttribute("data-remove-type"), button.getAttribute("data-remove-value") || "");
    });
    document.getElementById("clearFiltersButton").addEventListener("click", clearFilters);
    document.getElementById("brandLink").addEventListener("click", function (event) { event.preventDefault(); if (state.detailId) closeDetail(); else { clearFilters(); } });
    el.pagination.addEventListener("click", function (event) {
      var loadMore = event.target.closest("[data-river-load-more]");
      if (loadMore) {
        event.preventDefault();
        loadMoreRiverResults();
        return;
      }
    });
    el.riverList.addEventListener("click", function (event) {
      var editButton = event.target.closest("[data-edit-list]");
      if (editButton) {
        event.preventDefault();
        event.stopPropagation();
        settingsSelectedListId = editButton.getAttribute("data-edit-list") || "";
        openSettings("lists");
        return;
      }
      var deleteButton = event.target.closest("[data-delete-river]");
      if (deleteButton) {
        event.preventDefault();
        event.stopPropagation();
        deleteRiver(deleteButton.getAttribute("data-delete-river"));
        return;
      }
      var openButton = event.target.closest("[data-open-river]");
      if (openButton) {
        event.preventDefault();
        var riverId = openButton.getAttribute("data-open-river");
        openRiver(riverId, true);
      }
    });
    el.riverShortcuts.addEventListener("click", function (event) {
      var openButton = event.target.closest("[data-open-river]");
      if (!openButton) return;
      event.preventDefault();
      openRiver(openButton.getAttribute("data-open-river"), true);
    });
    el.riverToggle.addEventListener("click", function () {
      riversCollapsed = !riversCollapsed;
      saveRiversCollapsed();
      renderRivers();
    });
    el.mobileSearchRiverToggle.addEventListener("click", function () {
      riversCollapsed = !riversCollapsed;
      saveRiversCollapsed();
      renderRivers();
    });
    el.riverReadFilter.addEventListener("change", function () {
      riverReadMode = normalizeRiverReadMode(el.riverReadFilter.value);
      saveRiverReadMode();
      riverVisibleCount = loadBatchSize;
      var current = activeRiver();
      if (state.detailId && current && !riverItemMatchesReadFilter(state.detailId)) {
        state.detailId = "";
      detailEssayTab = "player";
        syncUrl(true);
      }
      render();
    });
    el.gameList.addEventListener("click", delegatedClick);
    el.detail.addEventListener("click", delegatedClick);
    el.detail.addEventListener("pointerover", function (event) {
      if (event.pointerType === "touch") return;
      var link = event.target.closest(".separate-screenshot-strip a");
      if (link) showScreenshotHoverPreview(link);
    });
    el.detail.addEventListener("pointerout", function (event) {
      if (event.pointerType === "touch") return;
      if (!event.target.closest(".separate-screenshot-strip a")) return;
      var next = event.relatedTarget && event.relatedTarget.closest ? event.relatedTarget.closest(".separate-screenshot-strip a") : null;
      if (!next) hideScreenshotHoverPreview();
    });
    el.detail.addEventListener("focusin", function (event) {
      var link = event.target.closest(".separate-screenshot-strip a");
      if (link) showScreenshotHoverPreview(link);
    });
    el.detail.addEventListener("focusout", function (event) {
      var next = event.relatedTarget && event.relatedTarget.closest ? event.relatedTarget.closest(".separate-screenshot-strip a") : null;
      if (!next) hideScreenshotHoverPreview();
    });
    window.addEventListener("blur", hideScreenshotHoverPreview);
    function captureMobileScrollAnchor(preferredId, preferFollowing) {
      if (!isMobileLayout()) return null;
      var viewportBottom = window.innerHeight || document.documentElement.clientHeight || 0;
      var cards = Array.prototype.slice.call(el.gameList.querySelectorAll("[data-mobile-game-card]"));
      var visible = cards.filter(function (card) {
        var rect = card.getBoundingClientRect();
        return rect.bottom > 0 && rect.top < viewportBottom;
      });
      var preferred = String(preferredId || "");
      var preferredIndex = cards.findIndex(function (card) { return card.getAttribute("data-mobile-game-card") === preferred; });
      var following = preferredIndex >= 0 ? cards.slice(preferredIndex + 1) : [];
      var anchor = null;
      if (preferFollowing && following.length) {
        anchor = following.find(function (card) {
          var rect = card.getBoundingClientRect();
          return rect.bottom > 0 && rect.top < viewportBottom;
        }) || following[0];
      }
      if (!anchor) anchor = visible.find(function (card) { return card.getAttribute("data-mobile-game-card") !== preferred; }) || visible[0];
      if (!anchor && following.length) anchor = following[0];
      if (!anchor) anchor = cards.find(function (card) { return card.getAttribute("data-mobile-game-card") === preferred; });
      if (!anchor) return null;
      var rect = anchor.getBoundingClientRect();
      var isFollowing = following.indexOf(anchor) >= 0;
      var edge = isFollowing ? "top" : (rect.top >= 0 ? "top" : "bottom");
      return {
        id: anchor.getAttribute("data-mobile-game-card"),
        edge: edge,
        value: edge === "top" ? rect.top : rect.bottom
      };
    }

    function setMobileScrollTop(top) {
      var root = document.documentElement;
      var body = document.body;
      var previousRootBehavior = root.style.scrollBehavior;
      var previousBodyBehavior = body.style.scrollBehavior;
      root.style.scrollBehavior = "auto";
      body.style.scrollBehavior = "auto";
      window.scrollTo({ top: top, left: 0, behavior: "instant" });
      root.scrollTop = top;
      body.scrollTop = top;
      root.style.scrollBehavior = previousRootBehavior;
      body.style.scrollBehavior = previousBodyBehavior;
    }

    function renderResultsPreservingMobileCard(id, preferFollowing) {
      var anchor = captureMobileScrollAnchor(id, preferFollowing);
      lockMobileReadObserver(700);
      renderResults();
      if (!anchor) return;
      var selector = '[data-mobile-game-card="' + String(anchor.id || "") + '"]';
      var afterCard = el.gameList.querySelector(selector);
      if (!afterCard) return;
      var afterRect = afterCard.getBoundingClientRect();
      var afterValue = anchor.edge === "top" ? afterRect.top : afterRect.bottom;
      var afterDocumentValue = afterValue + window.scrollY;
      var desiredScroll = afterDocumentValue - anchor.value;
      var maxScroll = Math.max(0, document.documentElement.scrollHeight - (window.innerHeight || document.documentElement.clientHeight || 0));
      desiredScroll = Math.max(0, Math.min(maxScroll, desiredScroll));
      if (Math.abs(window.scrollY - desiredScroll) <= 0.5) return;
      lockMobileReadObserver(700);
      setMobileScrollTop(desiredScroll);
    }

    function toggleMobileEssay(id) {
      id = String(id || "");
      var game = gameMap[id];
      if (!game) return;
      if (expandedMobileGameIds.has(id)) {
        expandedMobileGameIds.delete(id);
        delete mobileEssayTabs[id];
        renderResultsPreservingMobileCard(id, true);
        return;
      }
      expandedMobileGameIds.add(id);
      markGameRead(id);
      renderResultsPreservingMobileCard(id);
      if (game.detailStatus === "ready" || game.detailStatus === "loading") return;
      loadGameDetail(game, false).then(function () {
        if (expandedMobileGameIds.has(id)) renderResultsPreservingMobileCard(id);
      }).catch(function () {
        if (expandedMobileGameIds.has(id)) renderResultsPreservingMobileCard(id);
      });
    }

    function switchMobileEssayTab(id, tab) {
      id = String(id || "");
      var targetTab = tab === "improvement" ? "improvement" : "player";
      var game = gameMap[id];
      if (!game) return;
      if (targetTab === "improvement" && !String(game.improvement_essay || "").trim()) return;
      if ((mobileEssayTabs[id] || "player") === targetTab) return;
      mobileEssayTabs[id] = targetTab;
      renderResultsPreservingMobileCard(id);
      var card = el.gameList.querySelector('[data-mobile-game-card="' + id + '"]');
      var essayBox = card ? card.querySelector("[data-mobile-essay]") : null;
      if (essayBox) {
        var rect = essayBox.getBoundingClientRect();
        if (rect.top < 12) {
          lockMobileReadObserver(500);
          setMobileScrollTop(Math.max(0, window.scrollY + rect.top - 12));
        }
      }
    }

    function switchDetailEssayPage(page, scrollToTop) {
      var targetPage = page === "improvement" ? "improvement" : "player";
      var game = state.detailId ? gameMap[state.detailId] : null;
      if (!game) return;
      if (targetPage === "improvement" && !String(game.improvement_essay || "").trim()) return;
      if (detailEssayTab === targetPage) return;
      detailEssayTab = targetPage;
      rerenderDetailAtCurrentScroll();
      if (scrollToTop) {
        var section = document.getElementById("detailEssaySection");
        if (section) section.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }

    function delegatedClick(event) {
      var detailEssayPageBtn = event.target.closest("[data-detail-essay-page]");
      if (detailEssayPageBtn && !detailEssayPageBtn.disabled) {
        event.preventDefault();
        event.stopPropagation();
        switchDetailEssayPage(
          detailEssayPageBtn.getAttribute("data-detail-essay-page"),
          detailEssayPageBtn.getAttribute("data-scroll-essay-top") === "1"
        );
        return;
      }
      var mobileEssayTabBtn = event.target.closest("[data-mobile-essay-tab]");
      if (mobileEssayTabBtn) {
        event.preventDefault();
        event.stopPropagation();
        switchMobileEssayTab(
          mobileEssayTabBtn.getAttribute("data-mobile-essay-id"),
          mobileEssayTabBtn.getAttribute("data-mobile-essay-tab")
        );
        return;
      }
      var mobileEssayToggle = event.target.closest("[data-mobile-essay-toggle]");
      if (mobileEssayToggle) {
        event.preventDefault();
        event.stopPropagation();
        toggleMobileEssay(mobileEssayToggle.getAttribute("data-mobile-essay-toggle"));
        return;
      }
      var retryMobileDetail = event.target.closest("[data-retry-mobile-detail]");
      if (retryMobileDetail) {
        event.preventDefault();
        var retryMobileGame = gameMap[retryMobileDetail.getAttribute("data-retry-mobile-detail") || ""];
        if (retryMobileGame) loadGameDetail(retryMobileGame, true).then(function () { renderResultsPreservingMobileCard(retryMobileGame.appid); }).catch(function () { renderResultsPreservingMobileCard(retryMobileGame.appid); });
        return;
      }
      var retryDetail = event.target.closest("[data-retry-detail]");
      if (retryDetail) {
        event.preventDefault();
        var retryGame = gameMap[retryDetail.getAttribute("data-retry-detail") || ""];
        if (retryGame) {
          var retryRequest = loadGameDetail(retryGame, true);
          renderDetailStatus(retryGame);
          retryRequest.catch(function () {});
        }
        return;
      }
      var favoriteNext = event.target.closest("[data-favorite-next]");
      if (favoriteNext && !favoriteNext.disabled) {
        event.preventDefault();
        event.stopPropagation();
        favoriteAndNext(favoriteNext.getAttribute("data-favorite-next"));
        return;
      }
      var similarButton = event.target.closest("[data-similar-games]");
      if (similarButton && !similarButton.disabled) {
        event.preventDefault();
        event.stopPropagation();
        createSimilarGamesRiver(similarButton.getAttribute("data-similar-games"));
        return;
      }
      var quickFilter = event.target.closest("[data-quick-filter-type]");
      if (quickFilter) {
        event.preventDefault();
        event.stopPropagation();
        applyQuickFilter(quickFilter.getAttribute("data-quick-filter-type"), quickFilter.getAttribute("data-quick-filter-value") || "");
        return;
      }
      var favoriteButton = event.target.closest("[data-favorite-id]");
      if (favoriteButton) { event.preventDefault(); event.stopPropagation(); toggleFavorite(favoriteButton.getAttribute("data-favorite-id")); return; }
      var openButton = event.target.closest("[data-open-game]");
      if (openButton && !openButton.disabled) { event.preventDefault(); openDetail(openButton.getAttribute("data-open-game")); }
    }
    el.mobileFilter.addEventListener("click", openFilters);
    el.mobileHub.addEventListener("click", function () { if (el.filters.classList.contains("open")) closeFilters(); else openFilters(); });
    el.mobileDrawerClose.addEventListener("click", closeFilters);
    function mobileRiverClick(event) {
      var openButton = event.target.closest("[data-open-river]");
      if (!openButton || openButton.disabled) return;
      event.preventDefault();
      var riverId = openButton.getAttribute("data-open-river");
      openRiver(riverId, true);
      closeFilters();
    }
    el.mobileRiverList.addEventListener("click", mobileRiverClick);
    el.mobileSearchRiverList.addEventListener("click", mobileRiverClick);
    el.backdrop.addEventListener("click", closeFilters);
    window.addEventListener("popstate", function () {
      state = readUrlState();
      pendingRiverSourceIds = null;
      pendingSearch = null;
      if (!riverInitializationPending) restoreRiverStateFromUrl();
      riverVisibleCount = loadBatchSize;
      render();
    });
    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape") {
        if (!el.settingsBackdrop.hidden) {
          event.preventDefault();
          closeSettings();
          return;
        }
        if (state.detailId) {
          event.preventDefault();
          closeDetail();
          return;
        }
        var currentRiver = activeRiver();
        var currentIds = riverIdsForCurrentView(currentRiver);
        var currentBook = currentRiver && currentRiver.position !== null ? currentRiver.ids[currentRiver.position] : "";
        if (currentIds.indexOf(currentBook) < 0) currentBook = currentIds[0] || "";
        if (currentBook && gameMap[currentBook]) {
          event.preventDefault();
          openDetail(currentBook);
        }
        return;
      }
      if (!el.settingsBackdrop.hidden) return;
      if (event.target && ["INPUT", "TEXTAREA", "SELECT"].indexOf(event.target.tagName) >= 0) return;
      if (event.key === "m" || event.key === "M") {
        event.preventDefault();
        toggleMobilePreview();
        return;
      }
      if (state.detailId && (event.key === "b" || event.key === "B")) {
        event.preventDefault();
        togglePageSpoilers();
        return;
      }
      if (event.key === "/") {
        event.preventDefault();
        if (state.detailId) toggleDetailLayout(); else el.searchInput.focus();
        return;
      }
      if (state.detailId && (event.key === "f" || event.key === "F" || event.code === "ControlRight")) {
        event.preventDefault();
        toggleFavorite(state.detailId);
      }
      if (state.detailId && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
        var river = activeRiver();
        var navigationIds = river ? riverIdsForCurrentView(river, state.detailId) : lastResults.map(function (game) { return game.appid; });
        var position = navigationIds.indexOf(state.detailId);
        var targetPosition = event.key === "ArrowLeft" ? position - 1 : position + 1;
        if (targetPosition >= 0 && targetPosition < navigationIds.length) {
          event.preventDefault();
          openDetail(navigationIds[targetPosition]);
        }
      }
    });

    window.addEventListener("scroll", function () {
      hideScreenshotHoverPreview();
      noteMobileScroll();
    }, { passive: true });
    window.addEventListener("resize", function () {
      var nextMobileLayout = isMobileLayout();
      if (nextMobileLayout === lastMobileLayout) {
        if (nextMobileLayout) {
          refreshMobileTitleMarquees();
          refreshMobileCoreMarquees();
        }
        return;
      }
      syncMobileLayoutClass();
      if (portalReady) render();
    });
    initializePortalState();
  }());
