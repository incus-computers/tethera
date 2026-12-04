"use client";
import { useTranslation } from "@/components/storefront/StorefrontProvider";

import React, { useState, useEffect, useRef, useCallback } from "react";
import {
  MapPin,
  Search,
  CheckCircle2,
  Loader2,
} from "lucide-react";
import { validCustomerLocation } from "@/lib/shipping/locationValidation";
import { DeliveryLocation } from "../../lib/shipping/types";

interface GoogleMapPickerProps {
  initialLocation?: DeliveryLocation | null;
  onLocationSelect: (location: DeliveryLocation) => void;
  onCancel?: () => void;
}

interface PlacePrediction {
  place_id: string;
  description: string;
  main_text: string;
  secondary_text: string;
  source?: string;
  lat?: number;
  lng?: number;
  subdistrict?: string;
  city?: string;
  province?: string;
  postalCode?: string;
  areaId?: string;
}

export function GoogleMapPicker({
  initialLocation,
  onLocationSelect,
  onCancel,
}: GoogleMapPickerProps) {
  const {t}=useTranslation();
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const leafletMapRef = useRef<any>(null);
  const leafletMarkerRef = useRef<any>(null);
  const lookupSequence=useRef(0);

  const [searchQuery, setSearchQuery] = useState("");
  const [predictions, setPredictions] = useState<PlacePrediction[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [isGeocoding, setIsGeocoding] = useState(false);
  const [isMapLoaded, setIsMapLoaded] = useState(false);

  // Current selected pin position
  const [pinPosition, setPinPosition] = useState<{ lat: number; lng: number }>({
    lat: initialLocation?.latitude ?? -2.5489,
    lng: initialLocation?.longitude ?? 118.0149,
  });

  const [currentAddress, setCurrentAddress] = useState<string>(
    initialLocation?.address || ""
  );
  const [currentSubdistrict, setCurrentSubdistrict] = useState<string>(
    initialLocation?.subdistrict || ""
  );
  const [currentCity, setCurrentCity] = useState<string>(
    initialLocation?.city || ""
  );
  const [currentPostalCode, setCurrentPostalCode] = useState<string>(
    initialLocation?.postalCode || ""
  );
  const [currentAreaId, setCurrentAreaId] = useState<string | undefined>(
    initialLocation?.areaId
  );
  const [currentProvince,setCurrentProvince]=useState(initialLocation?.province||"");
  const [hasSelectedCoordinates,setHasSelectedCoordinates]=useState(initialLocation?.latitude!==undefined&&initialLocation?.longitude!==undefined);

  // =========================================================================
  // 1. REVERSE GEOCODE COORDINATES
  // =========================================================================
  const handleReverseGeocode = async (lat: number, lng: number) => {
    const lookup=++lookupSequence.current;
    setIsGeocoding(true);
    setCurrentAddress("");setCurrentSubdistrict("");setCurrentCity("");setCurrentProvince("");setCurrentPostalCode("");setCurrentAreaId(undefined);


    try {
      const res = await fetch(`/api/shipping/google/geocode?lat=${lat}&lng=${lng}`);
      if (res.ok) {
        const data = await res.json();if(lookup!==lookupSequence.current)return;
        if (data.success && data.location) {
          setCurrentAddress(data.location.address);
          setCurrentSubdistrict(data.location.subdistrict || "");
          setCurrentCity(data.location.city || "");
          setCurrentProvince(data.location.province || "");
          setCurrentPostalCode(data.location.postalCode || "");
          setCurrentAreaId(data.location.areaId);

        }
      }
    } catch (err) {
      console.warn("Reverse geocode request error:", err);
      setCurrentAddress("");setCurrentSubdistrict("");setCurrentCity("");setCurrentProvince("");setCurrentPostalCode("");setCurrentAreaId(undefined);
    } finally {
      if(lookup===lookupSequence.current)setIsGeocoding(false);
    }
  };

  // =========================================================================
  // 2. INITIALIZE INTERACTIVE MAP (Google Roadmap Tiles via Leaflet)
  // =========================================================================
  useEffect(() => {
    let isMounted = true;

    // Dynamically import Leaflet on client
    import("leaflet").then((L) => {
      if (!isMounted || !mapContainerRef.current) return;

      // Clean up previous instance if any
      if (leafletMapRef.current) {
        leafletMapRef.current.remove();
        leafletMapRef.current = null;
      }

      // Initialize map centered at pinPosition
      const map = L.map(mapContainerRef.current, {
        center: [pinPosition.lat, pinPosition.lng],
        zoom: initialLocation?.latitude!==undefined ? 14 : 5,
        zoomControl: true,
        attributionControl: false,
      });

      // Add Google Roadmap Tiles (with OpenStreetMap fallback)
      const googleTileLayer = L.tileLayer(
        "https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}",
        {
          maxZoom: 20,
          subdomains: ["mt0", "mt1", "mt2", "mt3"],
        }
      );

      // In case Google tiles are blocked by adblockers, fallback to OpenStreetMap
      googleTileLayer.on("tileerror", () => {
        L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
          maxZoom: 19,
        }).addTo(map);
      });

      googleTileLayer.addTo(map);

      // Custom sleek Red Google Maps style pin icon
      const customPinIcon = L.divIcon({
        className: "custom-map-pin",
        html: `
          <div style="position: relative; display: flex; flex-direction: column; align-items: center; transform: translate(-50%, -100%); cursor: grab;">
            <div style="background-color: #EF4444; color: white; width: 34px; height: 34px; border-radius: 50% 50% 50% 0; transform: rotate(-45deg); display: flex; align-items: center; justify-content: center; box-shadow: 0 4px 12px rgba(0,0,0,0.35); border: 2.5px solid white;">
              <div style="width: 10px; height: 10px; background-color: white; border-radius: 50%; transform: rotate(45deg);"></div>
            </div>
            <div style="width: 14px; height: 4px; background-color: rgba(0,0,0,0.25); border-radius: 50%; margin-top: 2px; filter: blur(1px);"></div>
          </div>
        `,
        iconSize: [34, 40],
        iconAnchor: [17, 40],
      });

      // Draggable marker on map
      const marker = L.marker([pinPosition.lat, pinPosition.lng], {
        icon: customPinIcon,
        draggable: true,
        opacity:initialLocation?.latitude!==undefined?1:0,
        autoPan: true,
      }).addTo(map);

      // Listener: Drag Marker moves pin & triggers reverse geocode
      marker.on("dragend", () => {
        const latLng = marker.getLatLng();
        setPinPosition({ lat: latLng.lat, lng: latLng.lng });setHasSelectedCoordinates(true);marker.setOpacity(1);
        handleReverseGeocode(latLng.lat, latLng.lng);
      });

      // Listener: Click on Map moves marker & triggers reverse geocode
      map.on("click", (e: any) => {
        marker.setLatLng(e.latlng);
        setPinPosition({ lat: e.latlng.lat, lng: e.latlng.lng });setHasSelectedCoordinates(true);marker.setOpacity(1);
        handleReverseGeocode(e.latlng.lat, e.latlng.lng);
      });

      leafletMapRef.current = map;
      leafletMarkerRef.current = marker;
      setIsMapLoaded(true);

      // Invalidate size once container settles
      setTimeout(() => {
        if (map) map.invalidateSize();
      }, 250);
    });

    return () => {
      isMounted = false;
      if (leafletMapRef.current) {
        leafletMapRef.current.remove();
        leafletMapRef.current = null;
      }
    };
  }, []);

  // Update map and marker when coordinates change programmatically
  const updateMapMarker = useCallback((lat: number, lng: number) => {
    setPinPosition({ lat, lng });setHasSelectedCoordinates(true);leafletMarkerRef.current?.setOpacity(1);
    if (leafletMapRef.current && leafletMarkerRef.current) {
      leafletMarkerRef.current.setLatLng([lat, lng]);
      leafletMapRef.current.flyTo([lat, lng], 15, { duration: 0.8 });
    }
  }, []);

  // =========================================================================
  // 3. AUTOCOMPLETE SEARCH
  // =========================================================================
  useEffect(() => {
    let active=true;
    if (!searchQuery || searchQuery.trim().length < 2) {
      setPredictions([]);
      setIsSearching(false);
      return;
    }

    setIsSearching(true);
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/shipping/google/autocomplete?input=${encodeURIComponent(searchQuery.trim())}`
        );
        if (res.ok) {
          const data = await res.json();if(!active)return;
          if (data.success && Array.isArray(data.predictions)) {
            setPredictions(data.predictions);
          }
        }
      } catch (err) {
        console.warn("Error fetching autocomplete predictions:", err);
      } finally {
        if(active)setIsSearching(false);
      }
    }, 280);

    return () => {active=false;clearTimeout(timer);};
  }, [searchQuery]);

  // =========================================================================
  // 4. SELECTING AN AUTOCOMPLETE PREDICTION
  // =========================================================================
  const handleSelectPrediction = async (prediction: PlacePrediction) => {
    setSearchQuery(prediction.main_text);
    setPredictions([]);

    if(prediction.source==="biteship"&&prediction.city&&prediction.province&&prediction.postalCode){
      ++lookupSequence.current;setIsGeocoding(false);setCurrentAddress("");setCurrentSubdistrict(prediction.subdistrict||"");setCurrentCity(prediction.city);setCurrentProvince(prediction.province);setCurrentPostalCode(prediction.postalCode);setCurrentAreaId(prediction.areaId);setHasSelectedCoordinates(false);leafletMarkerRef.current?.setOpacity(0);return;
    }
    // If prediction already has coordinates (from Photon / OSM / Biteship)
    if (prediction.lat !== undefined && prediction.lng !== undefined) {
      updateMapMarker(prediction.lat, prediction.lng);
      handleReverseGeocode(prediction.lat, prediction.lng);
      return;
    }

    // Geocode place_id via API
    const lookup=++lookupSequence.current;
    setIsGeocoding(true);
    setCurrentAddress("");setCurrentSubdistrict("");setCurrentCity("");setCurrentProvince("");setCurrentPostalCode("");setCurrentAreaId(undefined);
    try {
      const res = await fetch(
        `/api/shipping/google/geocode?place_id=${encodeURIComponent(prediction.place_id)}`
      );
      if (res.ok) {
        const data = await res.json();if(lookup!==lookupSequence.current)return;
        if (data.success && data.location) {
          const loc: DeliveryLocation = data.location;
          setCurrentAddress(loc.address);
          setCurrentSubdistrict(loc.subdistrict || "");
          setCurrentCity(loc.city || "");
          setCurrentProvince(loc.province || "");
          setCurrentPostalCode(loc.postalCode || "");
          setCurrentAreaId(loc.areaId);


          if (loc.latitude!==undefined && loc.longitude!==undefined) {
            updateMapMarker(loc.latitude, loc.longitude);
          }
        }
      }
    } catch (err) {
      console.error("Failed to geocode prediction:", err);
    } finally {
      if(lookup===lookupSequence.current)setIsGeocoding(false);
    }
  };

  // =========================================================================
  // =========================================================================
  // 7. CONFIRM LOCATION
  // =========================================================================
  const handleConfirmLocation = () => {
    const finalLocation: DeliveryLocation = {
      address: currentAddress,
      areaId: currentAreaId,
      subdistrict: currentSubdistrict,
      district: currentSubdistrict,
      city: currentCity,
      province: currentProvince,
      postalCode: currentPostalCode,
      ...(hasSelectedCoordinates?{latitude:pinPosition.lat,longitude:pinPosition.lng}:{}),
    };

    if(!validCustomerLocation(finalLocation))return;
    onLocationSelect(finalLocation);
  };

  return (
    <div className="space-y-4">
      {/* SEARCH BAR WITH LIVE AUTOCOMPLETE */}
      <div className="relative space-y-1.5">
        <label className="block text-xs font-bold text-zinc-800 dark:text-zinc-200">
          {t("Search Location or Sub-district:")}</label>
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 dark:text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t("Search location...")}
            className="w-full pl-10 pr-10 py-2.5 bg-slate-100/90 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-xl text-xs sm:text-sm text-zinc-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900 dark:focus:ring-zinc-400 focus:bg-white dark:focus:bg-zinc-800 transition-all shadow-2xs"
          />
          {isSearching && (
            <div className="absolute right-3 top-1/2 -translate-y-1/2">
              <Loader2 className="w-4 h-4 text-blue-600 dark:text-blue-400 animate-spin" />
            </div>
          )}
        </div>

        {/* Live Predictions Dropdown */}
        {predictions.length > 0 && (
          <div className="absolute left-0 right-0 z-30 mt-1 bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 rounded-xl shadow-xl max-h-60 overflow-y-auto p-1.5 space-y-1 divide-y divide-slate-100 dark:divide-zinc-800">
            {predictions.map((p) => (
              <button
                key={p.place_id}
                type="button"
                onClick={() => handleSelectPrediction(p)}
                className="w-full p-2.5 rounded-lg hover:bg-blue-50 dark:hover:bg-zinc-800 text-left transition flex items-start gap-2.5 group"
              >
                <div className="p-1.5 rounded-lg bg-blue-50 dark:bg-blue-950/40 group-hover:bg-blue-100 dark:group-hover:bg-blue-900/50 text-blue-700 dark:text-blue-400 shrink-0 mt-0.5">
                  <MapPin className="w-3.5 h-3.5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-bold text-zinc-900 dark:text-zinc-100 truncate">
                    {p.main_text}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-zinc-400 truncate">
                    {p.secondary_text || p.description}
                  </div>
                </div>
                <span className="text-[9px] uppercase font-bold text-slate-400 dark:text-zinc-400 bg-slate-100 dark:bg-zinc-800 px-1.5 py-0.5 rounded shrink-0">
                  {t("Select")}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* INTERACTIVE REAL MAP CANVAS */}
      <div className="relative rounded-2xl overflow-hidden border border-slate-300 dark:border-zinc-700 bg-slate-200 dark:bg-zinc-800 shadow-inner h-[320px] sm:h-[360px]">
        {/* Leaflet Google Roadmap Canvas */}
        <div ref={mapContainerRef} className="storefront-map w-full h-full z-10" />

        {/* Geocoding Loading Indicator */}
        {isGeocoding && (
          <div className="absolute inset-0 bg-white/50 dark:bg-black/50 backdrop-blur-2xs flex items-center justify-center z-30">
            <div className="px-4 py-2 bg-white dark:bg-zinc-900 rounded-xl shadow-lg border border-slate-200 dark:border-zinc-700 flex items-center gap-2 text-xs font-bold text-zinc-800 dark:text-zinc-200">
              <Loader2 className="w-4 h-4 animate-spin text-blue-600 dark:text-blue-400" />
              <span>{t("Pinpoint geocoding address...")}</span>
            </div>
          </div>
        )}
      </div>

      {/* SELECTED LOCATION DETAILS CARD */}
      <div className="p-3.5 bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-xl space-y-2.5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="p-2 rounded-xl bg-zinc-900 dark:bg-zinc-800 text-white shrink-0 mt-0.5">
              <MapPin className="w-4 h-4 text-emerald-400" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-black text-zinc-900 dark:text-zinc-100 truncate">
                  {currentAddress}
                </span>
              </div>
              <div className="text-[11px] text-slate-500 dark:text-zinc-400 mt-0.5 flex flex-wrap items-center gap-1.5">
                <span>Kecamatan: <strong>{currentSubdistrict}</strong></span>
                <span>•</span>
                <span>{currentCity}</span>
                {currentPostalCode && (
                  <>
                    <span>•</span>
                    <span>Kodepos {currentPostalCode}</span>
                  </>
                )}
              </div>
            </div>
          </div>


        </div>
      </div>

      <p className="text-xs text-slate-500">{t("The map starts at a preview location. Enter and confirm your actual delivery address.")}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {[["Street address",currentAddress,setCurrentAddress],["Subdistrict",currentSubdistrict,setCurrentSubdistrict],["City",currentCity,setCurrentCity],["Province",currentProvince,setCurrentProvince],["Postal code",currentPostalCode,setCurrentPostalCode]].map(([label,value,setter])=><label key={label as string} className="text-xs">{t(label as string)}<input value={value as string} maxLength={label==="Postal code"?5:250} onChange={e=>{(setter as (s:string)=>void)(e.target.value);setCurrentAreaId(undefined);}} className="mt-1 block min-h-[44px] w-full rounded-lg border bg-transparent px-3"/></label>)}
      </div>
      {/* MODAL ACTIONS */}
      <div className="flex items-center justify-end gap-2.5 pt-1">
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 font-bold text-xs transition"
          >
            {t("Cancel")}</button>
        )}
        <button
          type="button"
          disabled={isGeocoding||!validCustomerLocation({address:currentAddress,subdistrict:currentSubdistrict,city:currentCity,province:currentProvince,postalCode:currentPostalCode,...(hasSelectedCoordinates?{latitude:pinPosition.lat,longitude:pinPosition.lng}:{})})}
          onClick={handleConfirmLocation}
          className="px-5 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-white dark:text-white border border-transparent dark:border-zinc-700 font-bold text-xs shadow-md transition flex items-center gap-2"
        >
          <CheckCircle2 className="w-4 h-4 text-emerald-400" />
          <span>{t("Confirm Delivery Location")}</span>
        </button>
      </div>
    </div>
  );
}
