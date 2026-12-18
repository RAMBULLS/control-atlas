/* global document, URL, URLSearchParams, window */

(function () {
  "use strict";

  var CATALOG_NAMES = {
    "cmmc-2": "CMMC 2.0",
    "csf-2": "NIST CSF 2.0",
    "cui-policy": "CUI Program",
    "disa-cci": "DISA CCI",
    "disa-srg": "DISA SRG",
    "disa-stig": "DISA STIG",
    "dod-rai": "DoD AI Assurance",
    "dod-zt": "DoD Zero Trust",
    "fedramp-rev5": "FedRAMP Rev. 5",
    "fips-199": "FIPS 199",
    "fips-200": "FIPS 200",
    "mitre-attack": "MITRE ATT&CK",
    "mitre-attack-ics": "MITRE ATT&CK for ICS",
    "mitre-d3fend": "MITRE D3FEND",
    "nist-800-171": "SP 800-171 Rev. 3",
    "nist-800-171-rev2": "SP 800-171 Rev. 2",
    "nist-800-172": "SP 800-172 Rev. 3",
    "nist-800-37": "SP 800-37 Rev. 2",
    "nist-800-53": "SP 800-53 Rev. 5",
    "nist-800-53a": "SP 800-53A Rev. 5",
    "nist-800-53b": "SP 800-53B",
    "nist-ai-rmf": "AI RMF",
    "nist-ssdf": "SSDF"
  };

  function decode(value) {
    try {
      return decodeURIComponent(value || "");
    } catch {
      return value || "";
    }
  }

  function sharedCopy(key) {
    var node = document.getElementById("control-atlas-copy");
    if (!node) return null;
    try {
      return JSON.parse(node.textContent || "{}")[key] || null;
    } catch {
      return null;
    }
  }

  function routeIdentity() {
    var raw = window.location.hash.replace(/^#/, "") || "/";
    var routeUrl = new URL(raw, window.location.origin);
    var segments = routeUrl.pathname.split("/").filter(Boolean);
    var route = segments[0] || "";
    var query = routeUrl.searchParams;

    if (route === "pulse") {
      var pulseCopy = sharedCopy("pulse") || { title: "Pulse", summary: "See updates to the security guidance you use." };
      return { eyebrow: "", kind: "pulse", summary: pulseCopy.summary, title: pulseCopy.title };
    }
    if (route === "atlas") {
      var atlasCopy = sharedCopy("atlas") || { eyebrow: "THE WHOLE LANDSCAPE", summary: "Open any part of the landscape to see what is published inside it, and how much.", title: "Atlas" };
      var rawNode = query.get("node") || "";
      var nodeParts = decode(rawNode).split(":");
      var identifier = nodeParts[nodeParts.length - 1] || "";
      return identifier
        ? {
            eyebrow: atlasCopy.eyebrow || "",
            kind: "atlas",
            summary: atlasCopy.summary,
            title: identifier
          }
        : {
            eyebrow: atlasCopy.eyebrow || "",
            kind: "atlas",
            summary: atlasCopy.summary,
            title: atlasCopy.title
          };
    }
    if (route === "library") {
      var libraryCopy = sharedCopy("library") || { eyebrow: "", summary: "Search by identifier, title, or topic.", title: "Library" };
      var catalogId = segments[1] === "publication" ? decode(segments[2] || "") : "";
      return catalogId
        ? {
            eyebrow: libraryCopy.eyebrow || "",
            kind: "catalog",
            summary: libraryCopy.summary,
            title: CATALOG_NAMES[catalogId] || catalogId
          }
        : {
            eyebrow: libraryCopy.eyebrow || "",
            kind: "catalog",
            summary: libraryCopy.summary,
            title: libraryCopy.title
          };
    }
    if (route === "resources") {
      if (segments.length > 1) return null;
      var resourcesCopy = sharedCopy("resources") || { eyebrow: "", summary: "Find tools, training, and guidance for federal cybersecurity work.", title: "Resources" };
      return {
        eyebrow: resourcesCopy.eyebrow || "",
        kind: "resources",
        summary: resourcesCopy.summary,
        title: resourcesCopy.title
      };
    }
    if (route === "record") {
      var recordCopy = sharedCopy("record") || { eyebrow: "", summary: "Read the published text and record details.", title: "Record" };
      return {
        eyebrow: recordCopy.eyebrow || "",
        kind: "record",
        summary: recordCopy.summary,
        title: decode(segments.slice(2).join("/")) || recordCopy.title
      };
    }
    if (route === "compare") {
      var compareCopy = sharedCopy("compare") || { eyebrow: "", summary: "See how frameworks connect using published crosswalks.", title: "Compare" };
      return {
        eyebrow: compareCopy.eyebrow || "",
        kind: "compare",
        summary: compareCopy.summary,
        title: compareCopy.title
      };
    }
    if (route === "build") {
      var documentsCopy = sharedCopy("documents") || { eyebrow: "", summary: "Create starter cybersecurity documents from published sources.", title: "Templates" };
      return {
        eyebrow: documentsCopy.eyebrow || "",
        kind: "documents",
        summary: documentsCopy.summary,
        title: segments[1] === "tasks" ? "Tasks" : documentsCopy.title
      };
    }
    if (route === "sources") {
      if (query.get("source")) return null;
      var sourcesCopy = sharedCopy("sources") || { eyebrow: "", summary: "Check publication ownership, version, and update status.", title: "Sources" };
      return {
        eyebrow: sourcesCopy.eyebrow || "",
        kind: "sources",
        summary: sourcesCopy.summary,
        title: sourcesCopy.title
      };
    }
    if (route === "start") {
      var startCopy = sharedCopy("start") || { eyebrow: "", summary: "Not sure where to begin? Start here.", title: "Start here" };
      return {
        eyebrow: startCopy.eyebrow || "",
        kind: "start",
        summary: startCopy.summary,
        title: startCopy.title
      };
    }
    if (route === "guides") {
      if (query.get("pattern")) return null;
      var guidesCopy = sharedCopy("guides") || { eyebrow: "", summary: "Read practitioner context for each stage of the federal cybersecurity lifecycle.", title: "Guides" };
      return {
        eyebrow: guidesCopy.eyebrow || "",
        kind: "guides",
        summary: guidesCopy.summary,
        title: guidesCopy.title
      };
    }
    if (route === "about") {
      var aboutCopy = sharedCopy("about") || { eyebrow: "", summary: "About Control Atlas.", title: "About" };
      return {
        eyebrow: aboutCopy.eyebrow || "",
        kind: "about",
        summary: aboutCopy.summary,
        title: aboutCopy.title
      };
    }
    return null;
  }

  function isHome() {
    var route = window.location.hash.replace(/^#/, "");
    return route === "" || route === "/" || route.indexOf("/?") === 0;
  }

  function activateStaticArea(event) {
    var target = event.target.closest && event.target.closest('[data-home-area], [data-home-reset]');
    if (!target || (event.type === 'keydown' && event.key !== 'Enter' && event.key !== ' ')) return;
    event.preventDefault();
    var home = target.closest('.home-curated');
    if (!home) return;
    var area = target.getAttribute('data-home-area') || '';
    var name = area ? target.getAttribute('aria-label').replace(/^Select /, '') : '';
    home.querySelectorAll('[data-home-area]').forEach(function (node) {
      var selected = node.getAttribute('data-home-area') === area;
      node.setAttribute('aria-pressed', selected ? 'true' : 'false');
      node.querySelector('path').classList.toggle('is-selected', selected);
    });
    var inspector = home.querySelector('.home-map-inspector');
    inspector.querySelector('h2').textContent = name || 'Atlas';
    inspector.querySelector('p').textContent = name ? 'Explore publications about ' + name.toLowerCase() + '.' : 'Select a topic to explore related publications.';
    var open = inspector.querySelector('a');
    var href = area ? '#/atlas?atlasLimb=' + encodeURIComponent(area).replace(/%3A/g, ':') : '#/atlas';
    open.setAttribute('aria-label', name ? 'Open ' + name : 'Open the Atlas');
    open.setAttribute('href', href);
    open.setAttribute('data-route', href);
    open.textContent = (name ? 'Open ' + name : 'Open the Atlas') + ' →';
    inspector.querySelector('button').disabled = !area;
  }
  document.addEventListener('click', activateStaticArea);
  document.addEventListener('keydown', activateStaticArea);

  function isSearch() {
    return window.location.hash.replace(/^#/, "").indexOf("/library") === 0;
  }

  function setHidden(element, hidden) {
    if (element) element.toggleAttribute("hidden", hidden);
  }

  function remove(element) {
    if (element) element.remove();
  }

  function syncFirstPaintShell() {
    var root = document.getElementById("root");
    if (!root) return;
    var home = isHome();
    var search = isSearch();
    var identity = routeIdentity();
    var header = root.querySelector("[data-static-header]");
    if (header) header.setAttribute("data-view", home ? "home" : search ? "search" : identity ? identity.kind : "");
    if (header) {
      var globalQuery = header.querySelector("[data-global-search]");
      if (globalQuery) globalQuery.toggleAttribute("hidden", home || search);
      var route = (window.location.hash.replace(/^#/, "") || "/").split("?", 1)[0].split("/")[1] || "";
      var current = home ? "#/" : route === "record" || route === "library" ? "#/library"
        : ["atlas", "compare", "resources", "pulse"].includes(route) ? "#/" + route : "";
      header.querySelectorAll(".primary-nav a[href]").forEach(function (link) {
        if (link.getAttribute("href") === current) link.setAttribute("aria-current", "page");
        else link.removeAttribute("aria-current");
      });
    }
    var shell = root.querySelector("[data-static-route]");

    if (home) {
      remove(root.querySelector("[data-static-route]"));
      remove(root.querySelector("[data-static-search]"));
    } else if (search) {
      setHidden(root.querySelector("[data-static-home]"), true);
      remove(root.querySelector("[data-static-route]"));
    } else {
      // The initial route can return Home while its data-loader module is
      // pending. Keep that recovery surface until React actually starts.
      setHidden(root.querySelector("[data-static-home]"), true);
      remove(root.querySelector("[data-static-search]"));
    }

    if (search) root.dataset.staticSearchActive = "true";
    else delete root.dataset.staticSearchActive;

    if (identity && shell && !home && !search) {
      root.dataset.staticRouteActive = "true";
      root.dataset.staticRouteKind = identity.kind;
      var eyebrowNode = shell.querySelector("[data-static-route-eyebrow]");
      if (eyebrowNode) {
        var eyebrowText = (identity.eyebrow || "").trim();
        eyebrowNode.textContent = eyebrowText;
        if (!eyebrowText || eyebrowText.toLowerCase() === (identity.title || "").trim().toLowerCase()) {
          eyebrowNode.hidden = true;
        } else {
          eyebrowNode.removeAttribute("hidden");
        }
      }
      shell.querySelector("[data-static-route-title]").textContent = identity.title;
      shell.querySelector("[data-static-route-summary]").textContent = identity.summary;
      setHidden(shell.querySelector("[data-static-resource-companions]"), identity.kind !== "resources");
      shell.removeAttribute("hidden");
    } else if (shell) {
      setHidden(shell, true);
    }

    if (search) {
      var raw = window.location.hash.replace(/^#/, "");
      var queryIndex = raw.indexOf("?");
      var input = root.querySelector("[data-static-search-input]");
      if (input) {
        input.value = queryIndex === -1
          ? ""
          : new URLSearchParams(raw.slice(queryIndex + 1)).get("q") || "";
      }
    }
  }

  window.controlAtlasProgressiveRouteIdentity = routeIdentity;
  window.controlAtlasSyncFirstPaintShell = syncFirstPaintShell;
  // Production delivery starts this script in <head> so route requests can
  // overlap CSS. Initialize the actual shell after parsing, before deferred
  // modules execute; otherwise the head invocation has no root to configure.
  if (document.readyState === "loading") {
    var onParsed = function () {
      if (document.readyState === "loading") return;
      document.removeEventListener("readystatechange", onParsed);
      syncFirstPaintShell();
    };
    document.addEventListener("readystatechange", onParsed);
  } else {
    syncFirstPaintShell();
  }
})();
