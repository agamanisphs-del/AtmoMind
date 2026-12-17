const BACKEND_BASE_URL =
  window.location.hostname === "127.0.0.1" ||
  window.location.hostname === "localhost"
    ? "http://127.0.0.1:8000"
    : "https://atmomind.onrender.com";

const CITY_ALIASES = {
  prayagraj: "Allahabad"
};

const cityInput = document.getElementById("cityInput");
const searchBtn = document.getElementById("searchBtn");
const locationBtn = document.getElementById("locationBtn");
const unitToggleBtn = document.getElementById("unitToggleBtn");
const recentCitiesEl = document.getElementById("recentCities");
const weatherDisplay = document.getElementById("weatherDisplay");
const errorMsg = document.getElementById("errorMsg");
const forecastSection = document.getElementById("forecastSection");
const forecastStrip = document.getElementById("forecastStrip");

const chatBox = document.getElementById("chatBox");
const chatInput = document.getElementById("chatInput");
const sendChatBtn = document.getElementById("sendChatBtn");
const clearChatBtn = document.getElementById("clearChatBtn");
const quickPromptChips = document.querySelectorAll(".chip");

let currentUnit = "metric";
let lastWeatherData = null;
let lastForecastData = null;
let latestWeatherContext = "No weather data loaded yet.";
let chatHistory = [];

function scrollChatToBottom() {
  requestAnimationFrame(() => {
    chatBox.scrollTop = chatBox.scrollHeight;
  });
}

function convertTemp(tempC) {
  return currentUnit === "metric"
    ? Math.round(tempC)
    : Math.round((tempC * 9) / 5 + 32);
}

function formatTime(unixSeconds, timezoneOffset) {
  const date = new Date((unixSeconds + timezoneOffset) * 1000);
  const hours = date.getUTCHours();
  const minutes = String(date.getUTCMinutes()).padStart(2, "0");
  const period = hours >= 12 ? "PM" : "AM";
  const displayHour = hours % 12 || 12;
  return `${displayHour}:${minutes} ${period}`;
}

function formatMarkdown(text) {
  const boldPattern = new RegExp("\\*\\*(.*?)\\*\\*", "g");
  const bulletPattern = new RegExp("^\\s*\\*\\s+", "gm");
  const newlinePattern = new RegExp("\\n", "g");

  return text
    .split("&").join("&amp;")
    .split("<").join("&lt;")
    .split(">").join("&gt;")
    .replace(boldPattern, "<strong>$1</strong>")
    .replace(bulletPattern, "• ")
    .replace(newlinePattern, "<br>");
}

function applyWeatherTheme(conditionMain, tempC) {
  document.body.className = "";
  const key = (conditionMain || "").toLowerCase();
  const temp = typeof tempC === "number" ? tempC : 20;

  if (key === "rain" || key === "drizzle") {
    document.body.classList.add("rain");
    return;
  }
  if (key === "thunderstorm") {
    document.body.classList.add("thunderstorm");
    return;
  }
  if (key === "snow") {
    document.body.classList.add("snow");
    return;
  }
  if (key === "clear") {
    document.body.classList.add("sunny");
    return;
  }

  if (temp >= 28) {
    document.body.classList.add("temp-hot");
  } else if (temp >= 22) {
    document.body.classList.add("temp-warm");
  } else if (temp >= 16) {
    document.body.classList.add("temp-mild");
  } else if (temp >= 10) {
    document.body.classList.add("temp-cool");
  } else {
    document.body.classList.add("temp-cold");
  }
}

function getRecentCities() {
  try {
    return JSON.parse(localStorage.getItem("weatherAiRecentCities") || "[]");
  } catch {
    return [];
  }
}

function saveRecentCity(cityName) {
  if (!cityName) return;
  const existing = getRecentCities().filter(
    (c) => c.toLowerCase() !== cityName.toLowerCase()
  );
  const updated = [cityName, ...existing].slice(0, 5);
  localStorage.setItem("weatherAiRecentCities", JSON.stringify(updated));
  renderRecentCities();
}

function renderRecentCities() {
  const cities = getRecentCities();
  recentCitiesEl.innerHTML = "";
  if (!cities.length) {
    recentCitiesEl.classList.add("hidden");
    return;
  }
  cities.forEach((city) => {
    const pill = document.createElement("button");
    pill.type = "button";
    pill.className = "recent-pill";
    pill.textContent = city;
    pill.addEventListener("click", () => {
      cityInput.value = city;
      getWeatherByCity(city);
    });
    recentCitiesEl.appendChild(pill);
  });
  recentCitiesEl.classList.remove("hidden");
}

async function resolveCityCoords(city) {
  const queries = [`${city},IN`, city];

  for (const q of queries) {
    try {
      const geoUrl = `${BACKEND_BASE_URL}/api/geo?q=${encodeURIComponent(q)}&limit=1`;
      const geoRes = await fetch(geoUrl);
      if (!geoRes.ok) continue;
      const geoData = await geoRes.json();
      if (Array.isArray(geoData) && geoData.length > 0) {
        return {
          lat: geoData[0].lat,
          lon: geoData[0].lon,
          label: city.trim().replace(/\b\w/g, (ch) => ch.toUpperCase())
        };
      }
    } catch {
      // Try next query candidate
    }
  }
  return null;
}

async function getWeatherByCity(city, isAliasRetry = false) {
  const cleanCity = (city || "").trim();
  if (!cleanCity) return;

  errorMsg.classList.add("hidden");

  try {
    const weatherUrl = `${BACKEND_BASE_URL}/api/weather?q=${encodeURIComponent(cleanCity)}&units=metric`;
    const forecastUrl = `${BACKEND_BASE_URL}/api/forecast?q=${encodeURIComponent(cleanCity)}&units=metric`;

    const [weatherRes, forecastRes] = await Promise.all([
      fetch(weatherUrl),
      fetch(forecastUrl)
    ]);
    const weatherData = await weatherRes.json();

    if (weatherRes.ok && weatherData && weatherData.main) {
      lastWeatherData = weatherData;
      saveRecentCity(weatherData.name);
      lastForecastData = forecastRes.ok ? await forecastRes.json() : null;
      updateWeatherUI(weatherData, lastForecastData);
      return;
    }

    const coords = await resolveCityCoords(cleanCity);
    if (coords) {
      const ok = await getWeatherByCoords(coords.lat, coords.lon, coords.label, false);
      if (ok) return;
    }

    const mappedName = CITY_ALIASES[cleanCity.toLowerCase()];
    if (!isAliasRetry && mappedName && mappedName.toLowerCase() !== cleanCity.toLowerCase()) {
      await getWeatherByCity(mappedName, true);
      return;
    }

    const message = weatherData?.message || `City not found (${weatherRes.status})`;
    console.warn("getWeatherByCity unresolved:", message);
    showError(message);
  } catch (err) {
    console.error("getWeatherByCity failed:", err);
    showError(err.message);
  }
}

async function getWeatherByCoords(lat, lon, customLabel = null, showErrors = true) {
  try {
    if (showErrors) {
      errorMsg.classList.add("hidden");
    }

    const weatherUrl = `${BACKEND_BASE_URL}/api/weather?lat=${lat}&lon=${lon}&units=metric`;
    const forecastUrl = `${BACKEND_BASE_URL}/api/forecast?lat=${lat}&lon=${lon}&units=metric`;

    const [weatherRes, forecastRes] = await Promise.all([
      fetch(weatherUrl),
      fetch(forecastUrl)
    ]);
    const weatherData = await weatherRes.json();

    if (!weatherRes.ok || !weatherData || !weatherData.main) {
      const message = weatherData?.message || `Request failed (${weatherRes.status})`;
      if (showErrors) {
        showError(message);
      }
      return false;
    }

    if (customLabel) {
      weatherData.name = customLabel;
    }

    lastWeatherData = weatherData;
    saveRecentCity(weatherData.name);
    lastForecastData = forecastRes.ok ? await forecastRes.json() : null;

    updateWeatherUI(weatherData, lastForecastData);
    return true;
  } catch (err) {
    console.error("getWeatherByCoords failed:", err);
    if (showErrors) {
      showError(err.message);
    }
    return false;
  }
}

function renderForecastStrip(forecastData, timezoneOffset, unitSymbol) {
  forecastStrip.innerHTML = "";
  if (!forecastData || !Array.isArray(forecastData.list) || !forecastData.list.length) {
    forecastSection.classList.add("hidden");
    return;
  }

  const nextSlots = forecastData.list.slice(0, 8);
  nextSlots.forEach((slot) => {
    const card = document.createElement("div");
    card.className = "forecast-card";

    const timeEl = document.createElement("span");
    timeEl.className = "forecast-time";
    timeEl.textContent = formatTime(slot.dt, timezoneOffset);

    const iconEl = document.createElement("img");
    iconEl.src = `https://openweathermap.org/img/wn/${slot.weather[0].icon}.png`;
    iconEl.alt = slot.weather[0].description;

    const tempEl = document.createElement("span");
    tempEl.className = "forecast-temp";
    tempEl.textContent = `${convertTemp(slot.main.temp)}${unitSymbol}`;

    card.appendChild(timeEl);
    card.appendChild(iconEl);
    card.appendChild(tempEl);
    forecastStrip.appendChild(card);
  });

  forecastSection.classList.remove("hidden");
}

function updateWeatherUI(data, forecastData = lastForecastData) {
  const isMetric = currentUnit === "metric";
  const temp = convertTemp(data.main.temp);
  const feelsLike = convertTemp(data.main.feels_like);
  const unitSymbol = isMetric ? "°C" : "°F";
  const wind = isMetric
    ? `${(data.wind.speed * 3.6).toFixed(1)} km/h`
    : `${(data.wind.speed * 2.237).toFixed(1)} mph`;
  const visibility = data.visibility ? `${(data.visibility / 1000).toFixed(1)} km` : "N/A";
  const sunrise = formatTime(data.sys.sunrise, data.timezone);
  const sunset = formatTime(data.sys.sunset, data.timezone);

  document.getElementById("cityName").textContent = `${data.name}, ${data.sys.country}`;
  document.getElementById("weatherDesc").textContent = data.weather[0].description;
  document.getElementById("temperature").textContent = `${temp}${unitSymbol}`;
  document.getElementById("humidity").textContent = `${data.main.humidity}%`;
  document.getElementById("windSpeed").textContent = wind;
  document.getElementById("feelsLike").textContent = `${feelsLike}${unitSymbol}`;
  document.getElementById("visibility").textContent = visibility;
  document.getElementById("sunrise").textContent = sunrise;
  document.getElementById("sunset").textContent = sunset;
  document.getElementById("weatherIcon").src = `https://openweathermap.org/img/wn/${data.weather[0].icon}@2x.png`;

  applyWeatherTheme(data.weather[0].main, data.main.temp);
  renderForecastStrip(forecastData, data.timezone, unitSymbol);
  weatherDisplay.classList.remove("hidden");

  latestWeatherContext = `City: ${data.name}, ${data.sys.country}. Condition: ${data.weather[0].description}. Temperature: ${temp}${unitSymbol} (feels like ${feelsLike}${unitSymbol}). Humidity: ${data.main.humidity}%. Wind speed: ${wind}. Visibility: ${visibility}. Sunrise: ${sunrise}, Sunset: ${sunset}.`;
}

function showError(message) {
  weatherDisplay.classList.add("hidden");
  errorMsg.textContent = `Error: ${message}`;
  errorMsg.classList.remove("hidden");
}

function appendMessage(text, sender, isHtml = false) {
  const div = document.createElement("div");
  div.classList.add("message", sender);
  if (isHtml) {
    div.innerHTML = text;
  } else {
    div.textContent = text;
  }
  chatBox.appendChild(div);
  scrollChatToBottom();
  return div;
}

async function askGemini() {
  const userQuestion = chatInput.value.trim();
  if (!userQuestion) return;

  appendMessage(userQuestion, "user");
  chatInput.value = "";
  const loadingMsg = appendMessage("Thinking...", "bot");

  const recentHistoryText = chatHistory
    .slice(-4)
    .map((m) => `${m.role === "user" ? "User" : "Assistant"}: ${m.text}`)
    .join("\n");

  const prompt = `You are a helpful, concise weather assistant.
Current Weather Context: ${latestWeatherContext}
${recentHistoryText ? `Recent Conversation:\n${recentHistoryText}\n` : ""}User Question: ${userQuestion}
Give a short, practical answer under 120 words based on the weather context above.`;

  try {
    const res = await fetch(`${BACKEND_BASE_URL}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt })
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data?.error?.message || data?.detail || `Chat request failed (${res.status})`);
    }

    const reply =
      data?.candidates?.[0]?.content?.parts?.[0]?.text ||
      "Sorry, I couldn't generate a response right now.";

    loadingMsg.innerHTML = formatMarkdown(reply);
    chatHistory.push({ role: "user", text: userQuestion });
    chatHistory.push({ role: "bot", text: reply });
    scrollChatToBottom();
  } catch (err) {
    console.error("askGemini failed:", err);
    loadingMsg.textContent = `Error: ${err.message}`;
  }
}

searchBtn.addEventListener("click", () => getWeatherByCity(cityInput.value.trim()));
cityInput.addEventListener("keypress", (e) => {
  if (e.key === "Enter") getWeatherByCity(cityInput.value.trim());
});

unitToggleBtn.addEventListener("click", () => {
  currentUnit = currentUnit === "metric" ? "imperial" : "metric";
  unitToggleBtn.textContent = currentUnit === "metric" ? "°C" : "°F";
  if (lastWeatherData) {
    updateWeatherUI(lastWeatherData, lastForecastData);
  }
});

locationBtn.addEventListener("click", () => {
  if (navigator.geolocation) {
    navigator.geolocation.getCurrentPosition(
      (pos) => getWeatherByCoords(pos.coords.latitude, pos.coords.longitude),
      (geoErr) => {
        console.error("Geolocation error:", geoErr);
        showError(geoErr.message || "Location access denied. Please search by city name.");
      }
    );
  } else {
    showError("Geolocation is not supported by your browser.");
  }
});

quickPromptChips.forEach((chip) => {
  chip.addEventListener("click", () => {
    chatInput.value = chip.dataset.prompt;
    askGemini();
  });
});

clearChatBtn.addEventListener("click", () => {
  chatHistory = [];
  chatBox.innerHTML = `<div class="message bot">Hi! Search for a city first, then ask me anything about the weather—like what to wear or if you need an umbrella.</div>`;
});

sendChatBtn.addEventListener("click", askGemini);
chatInput.addEventListener("keypress", (e) => {
  if (e.key === "Enter") askGemini();
});

renderRecentCities();
