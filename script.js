"use strict";

const searchUrl = "https://geocoding-api.open-meteo.com/v1/search";
const forecastUrl = "https://api.open-meteo.com/v1/forecast";
const cacheDuration = 30 * 60 * 1000;
const storagePrefix = "my-city-weather:";

const weatherGroups = [
  { codes: [0], label: "صاف", icon: "☀️" },
  { codes: [1, 2], label: "کمی ابری", icon: "🌤️" },
  { codes: [3], label: "ابری", icon: "☁️" },
  { codes: [45, 48], label: "مه", icon: "🌫️" },
  { codes: [51, 53, 55, 56, 57], label: "نم‌نم باران", icon: "🌦️" },
  { codes: [61, 63, 65, 66, 67], label: "باران", icon: "🌧️" },
  { codes: [71, 73, 75, 77], label: "برف", icon: "❄️" },
  { codes: [80, 81, 82], label: "رگبار باران", icon: "🌧️" },
  { codes: [85, 86], label: "رگبار برف", icon: "🌨️" },
  { codes: [95, 96, 99], label: "رعد و برق", icon: "⛈️" }
];

const searchForm = document.querySelector("#search-form");
const cityInput = document.querySelector("#city-input");
const searchButton = document.querySelector("#search-button");
const unitButton = document.querySelector("#unit-button");
const message = document.querySelector("#message");
const results = document.querySelector("#results");
const resultsList = document.querySelector("#results-list");
const recent = document.querySelector("#recent");
const recentList = document.querySelector("#recent-list");
const emptyState = document.querySelector("#empty-state");
const weather = document.querySelector("#weather");
const currentCard = document.querySelector("#current-card");
const cityName = document.querySelector("#city-name");
const forecastList = document.querySelector("#forecast-list");
const forecastTemplate = document.querySelector("#forecast-template");

const number = new Intl.NumberFormat("fa-IR", { maximumFractionDigits: 1 });
const percent = new Intl.NumberFormat("fa-IR", { style: "percent" });
const weekday = new Intl.DateTimeFormat("fa-IR", { weekday: "long", timeZone: "UTC" });

const savedCities = readStorage("recent");
let recentCities = Array.isArray(savedCities) ? savedCities : [];
let unit = readStorage("unit") === "F" ? "F" : "C";
let displayedWeather = null;
let busy = false;

// Keep the page usable if browser storage is blocked.
function readStorage(key) {
  try {
    return JSON.parse(localStorage.getItem(storagePrefix + key));
  } catch {
    return null;
  }
}

// Save a setting or cached response when storage is available.
function writeStorage(key, value) {
  try {
    localStorage.setItem(storagePrefix + key, JSON.stringify(value));
  } catch {
    // The current page can still work without saving.
  }
}

// Use the city's coordinates so translated names share a cache.
function cityKey(city) {
  return `${city.latitude},${city.longitude}`;
}

// Use the same description and icon in both weather sections.
function weatherCondition(code) {
  for (const group of weatherGroups) {
    if (group.codes.includes(code)) {
      return group;
    }
  }

  return { label: "نامشخص", icon: "❔" };
}

// Convert the original Celsius value only when displaying it.
function temperature(value) {
  if (!Number.isFinite(value)) {
    return "—";
  }

  const converted = unit === "F" ? value * 9 / 5 + 32 : value;
  return `${number.format(converted)} °${unit}`;
}

// Format percentages with Persian digits.
function percentage(value) {
  return Number.isFinite(value) ? percent.format(value / 100) : "—";
}

// Set the message in the page's live status area.
function showMessage(text, kind = "") {
  message.dataset.kind = kind;
  message.textContent = text;
}

// Block duplicate searches and city selections while waiting.
function setBusy(value) {
  busy = value;
  searchButton.disabled = value;

  for (const button of document.querySelectorAll(".city-option, .recent-city")) {
    button.disabled = value;
  }
}

// Build the API URL and treat non-2xx responses as errors.
async function requestJson(baseUrl, parameters) {
  const url = new URL(baseUrl);
  url.search = new URLSearchParams(parameters);
  const response = await fetch(url, {
    cache: "no-store",
    signal: AbortSignal.timeout(12000)
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return response.json();
}

// Request the current conditions and seven daily forecasts together.
async function fetchWeather(city) {
  const data = await requestJson(forecastUrl, {
    latitude: city.latitude,
    longitude: city.longitude,
    current: "temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code,is_day",
    daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max",
    timezone: "auto",
    forecast_days: "7"
  });

  if (!data.current || !Array.isArray(data.daily?.time)) {
    throw new Error("Missing forecast data");
  }
  return data;
}

// Show the five most recently viewed cities under the form.
function renderRecentCities() {
  recentList.replaceChildren();
  recent.hidden = recentCities.length === 0;

  for (const city of recentCities) {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "recent-city";
    button.dir = "auto";
    button.textContent = city.name;
    button.title = [city.name, city.admin1, city.country].filter(Boolean).join("، ");
    button.disabled = busy;
    button.addEventListener("click", selectCity.bind(null, city, ""));
    item.append(button);
    recentList.append(item);
  }
}

// Move a viewed city to the front without keeping duplicates.
function rememberCity(city, searchName) {
  const key = cityKey(city);
  const existing = recentCities.find(previous => cityKey(previous) === key);
  const searchNames = new Set(existing?.searchNames);
  if (searchName) {
    searchNames.add(searchName.toLowerCase());
  }

  const updated = [{ ...city, searchNames: [...searchNames].slice(-5) }];

  for (const previous of recentCities) {
    if (cityKey(previous) !== key && updated.length < 5) {
      updated.push(previous);
    }
  }

  recentCities = updated;
  writeStorage("recent", recentCities);
  renderRecentCities();
}

// Show a separate button for each matching city.
function renderResults(places, searchName) {
  resultsList.replaceChildren();

  for (const place of places) {
    const item = document.createElement("li");
    const button = document.createElement("button");
    const name = document.createElement("strong");
    const region = document.createElement("span");

    button.type = "button";
    button.className = "city-option";
    button.disabled = busy;
    button.addEventListener("click", selectCity.bind(null, place, searchName));
    name.dir = "auto";
    name.textContent = place.name;
    region.dir = "auto";
    region.textContent = [
      place.admin1 || "استان نامشخص",
      place.country || "کشور نامشخص"
    ].join("، ");

    button.append(name, region);
    item.append(button);
    resultsList.append(item);
  }

  results.hidden = false;
  document.querySelector("#results-heading").focus();
}

// Render the daily arrays using the same index for every field.
function renderForecast(daily) {
  forecastList.replaceChildren();

  for (const [index, date] of daily.time.entries()) {
    const card = forecastTemplate.content.cloneNode(true);
    const condition = weatherCondition(daily.weather_code?.[index]);
    card.querySelector(".day-name").textContent = index === 0
      ? "امروز"
      : weekday.format(new Date(date));
    card.querySelector(".day-icon").textContent = condition.icon;
    card.querySelector(".day-label").textContent = condition.label;
    card.querySelector(".day-high").textContent = temperature(daily.temperature_2m_max?.[index]);
    card.querySelector(".day-low").textContent = temperature(daily.temperature_2m_min?.[index]);
    card.querySelector(".day-rain-value").textContent = percentage(daily.precipitation_probability_max?.[index]);
    forecastList.append(card);
  }
}

// Fill the current card and apply its night class when needed.
function renderWeather(city, data) {
  const current = data.current;
  const condition = weatherCondition(current.weather_code);
  const isNight = current.is_day === 0;

  currentCard.classList.toggle("night", isNight);
  cityName.textContent = city.name;
  cityName.dir = "auto";
  document.querySelector("#country-name").textContent = city.country || "کشور نامشخص";
  document.querySelector("#current-condition").textContent = condition.label;
  document.querySelector("#current-icon").textContent = isNight && current.weather_code === 0
    ? "🌙"
    : condition.icon;
  document.querySelector("#current-temperature").textContent = temperature(current.temperature_2m);
  document.querySelector("#feels-like").textContent = temperature(current.apparent_temperature);
  document.querySelector("#humidity").textContent = percentage(current.relative_humidity_2m);
  document.querySelector("#wind").textContent = Number.isFinite(current.wind_speed_10m)
    ? `${number.format(current.wind_speed_10m)} کیلومتر بر ساعت`
    : "—";

  renderForecast(data.daily);
  weather.hidden = false;
}

// Use a fresh cache entry or fall back to an old one if the request fails.
async function loadWeather(city, searchName) {
  results.hidden = true;
  emptyState.hidden = true;
  weather.hidden = true;
  displayedWeather = null;

  const key = `forecast:${cityKey(city)}`;
  const cached = readStorage(key);
  const age = Date.now() - cached?.savedAt;
  const usableCache = cached?.data?.current && Array.isArray(cached.data.daily?.time)
    && Number.isFinite(age) && age >= 0;
  let data;

  if (usableCache && age < cacheDuration) {
    data = cached.data;
    const minutes = number.format(Math.floor(age / 60000));
    showMessage(`داده از حافظهٔ موقت نمایش داده می‌شود. زمان دریافت: ${minutes} دقیقه پیش.`);
  } else {
    showMessage("در حال دریافت وضعیت هوا…");
    try {
      data = await fetchWeather(city);
      writeStorage(key, { savedAt: Date.now(), data });
      showMessage("");
    } catch {
      if (!usableCache) {
        showMessage("دریافت وضعیت هوا ممکن نشد. اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.", "error");
        return;
      }

      data = cached.data;
      const minutes = number.format(Math.floor(age / 60000));
      showMessage(`دریافت وضعیت تازه ممکن نشد. دادهٔ قدیمی از حافظهٔ موقت (دریافت‌شده ${minutes} دقیقه پیش).`, "stale");
    }
  }

  displayedWeather = { city, data };
  renderWeather(city, data);
  rememberCity(city, searchName);
  cityName.focus();
}

// Use a selected city's coordinates directly.
async function selectCity(city, searchName) {
  if (busy) {
    return;
  }

  cityInput.value = city.name;
  cityInput.removeAttribute("aria-invalid");
  setBusy(true);
  try {
    await loadWeather(city, searchName);
  } finally {
    setBusy(false);
  }
}

// Submit through the form so the button and Enter work the same way.
async function search(event) {
  event.preventDefault();
  if (busy) {
    return;
  }

  const name = cityInput.value.trim();
  if (!name) {
    cityInput.setAttribute("aria-invalid", "true");
    showMessage("لطفاً نام شهر را وارد کنید.", "error");
    cityInput.focus();
    return;
  }

  cityInput.removeAttribute("aria-invalid");
  results.hidden = true;
  emptyState.hidden = true;
  weather.hidden = true;
  displayedWeather = null;
  showMessage("در حال جستجوی شهر…");
  setBusy(true);

  try {
    let places;
    try {
      const data = await requestJson(searchUrl, { name, count: "5", language: "fa" });
      places = data.results ?? [];
    } catch {
      // A recent city already has coordinates if search is unavailable.
      const term = name.toLowerCase();
      places = recentCities.filter(city => city.name.toLowerCase() === term || city.searchNames?.includes(term));
      if (places.length === 0) {
        showMessage("جستجوی شهر ممکن نشد. اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.", "error");
        return;
      }
    }

    if (places.length === 0) {
      showMessage("شهری با این نام پیدا نشد.", "error");
    } else if (places.length === 1) {
      await loadWeather(places[0], name);
    } else {
      showMessage("");
      renderResults(places, name);
    }
  } finally {
    setBusy(false);
  }
}

// Update the unit button to show its next action.
function updateUnitButton() {
  unitButton.textContent = unit === "C" ? "نمایش به فارنهایت" : "نمایش به سلسیوس";
}

// Redraw the same weather data when the unit changes.
function toggleUnit() {
  unit = unit === "C" ? "F" : "C";
  writeStorage("unit", unit);
  updateUnitButton();

  if (displayedWeather) {
    renderWeather(displayedWeather.city, displayedWeather.data);
  }
}

searchForm.addEventListener("submit", search);
unitButton.addEventListener("click", toggleUnit);
updateUnitButton();
renderRecentCities();
