import { ArrowRight, Camera, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import type { AppRoute } from '../types/vision';

interface LandingViewProps {
  onNavigate: (route: AppRoute) => void;
}

const HERO_IMAGE = '/src/assets/images/hero_hand_tracking_1797777235450.jpg';
const SENSOR_IMAGE = '/src/assets/images/vision_sensor_macro_1797777236759.jpg';

export function LandingView({ onNavigate }: LandingViewProps) {
  const [heroError, setHeroError] = useState(false);
  const [sensorError, setSensorError] = useState(false);

  return (
    <div className="bg-white pb-16">
      {/* Hero section */}
      <section className="border-b border-slate-200 bg-white">
        <div className="mx-auto grid max-w-7xl grid-cols-1 items-center gap-10 px-5 py-14 sm:px-6 lg:grid-cols-12 lg:py-20 lg:px-8">
          {/* Left editorial copy */}
          <div className="flex flex-col justify-center lg:col-span-6">
            <h1 className="font-display text-4xl font-semibold tracking-tight text-slate-900 sm:text-5xl lg:text-[3.5rem] lg:leading-[1.08] [text-wrap:balance]">
              Control the screen with your hands
            </h1>
            <p className="mt-5 max-w-xl text-base leading-relaxed text-slate-600">
              A browser-based virtual mouse controller and two-hand finger counter powered by real-time MediaPipe 21-landmark detection. Move, click, drag, and scroll inside the interactive workspace using only your webcam or virtual camera app.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-4">
              <button
                type="button"
                onClick={() => onNavigate('dashboard')}
                className="inline-flex items-center gap-2 rounded-lg bg-sky-600 px-5 py-3 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-sky-700 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Camera className="h-4 w-4" />
                Open Controller
              </button>
              <button
                type="button"
                onClick={() => onNavigate('gestures')}
                className="inline-flex items-center gap-1.5 py-2 text-sm font-medium text-slate-600 transition-colors hover:text-sky-600 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Gesture guide
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-10 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-slate-200 pt-6 text-xs text-slate-500">
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5 text-sky-600" />
                100% local browser processing
              </span>
              <span aria-hidden="true" className="text-slate-300">·</span>
              <span>No video uploads</span>
              <span aria-hidden="true" className="text-slate-300">·</span>
              <span>Controls the in-app virtual cursor</span>
            </div>
          </div>

          {/* Right hero visual framed cleanly on white canvas */}
          <div className="relative overflow-hidden rounded-2xl border border-slate-200 bg-[#040811] shadow-sm lg:col-span-6">
            {!heroError ? (
              <img
                src={HERO_IMAGE}
                alt="Human hand tracked with delicate cyan optical landmark wireframe lines"
                referrerPolicy="no-referrer"
                onError={() => setHeroError(true)}
                className="aspect-[16/11] w-full object-cover object-center"
              />
            ) : (
              <div className="flex aspect-[16/11] w-full items-center justify-center bg-slate-100 p-8 text-center">
                <p className="font-display text-lg text-slate-700">
                  Real-time 21-landmark optical hand tracking
                </p>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Core Capabilities Strip */}
      <section className="mx-auto max-w-7xl px-5 pt-16 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 gap-8 md:grid-cols-3 border-b border-slate-200 pb-14">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900">
              01. Adaptive Pointer Engine
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              Your index fingertip maps smoothly from webcam space to viewport coordinates with velocity-adaptive filtering to eliminate jitter while staying responsive on fast sweeps.
            </p>
          </div>
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900">
              02. Full Gesture Suite
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              Distinct postures for Left Click, Double Click, Right Click, Drag and Drop, and Vertical Scroll trigger real interactions across buttons, menus, cards, and scrollable feeds.
            </p>
          </div>
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900">
              03. Simultaneous Two-Hand Counting
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              Detects left and right hands independently at up to 21 landmarks each, counting extended fingers per hand and outputting a live combined total from 0 to 10.
            </p>
          </div>
        </div>
      </section>

      {/* Optical Engine & Privacy Section */}
      <section className="mx-auto max-w-7xl px-5 pt-16 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 lg:items-center">
          <div className="lg:col-span-5 overflow-hidden rounded-2xl border border-slate-200 bg-[#0A101E] shadow-sm">
            {!sensorError ? (
              <img
                src={SENSOR_IMAGE}
                alt="Precision matte-black webcam glass lens with subtle cyan optical reflection"
                referrerPolicy="no-referrer"
                onError={() => setSensorError(true)}
                className="aspect-[4/3] w-full object-cover"
              />
            ) : (
              <div className="aspect-[4/3] w-full bg-slate-100" />
            )}
          </div>

          <div className="lg:col-span-7 space-y-5">
            <h2 className="font-display text-2xl font-semibold tracking-tight text-slate-900 sm:text-3xl [text-wrap:balance]">
              Built for privacy and honest browser boundaries
            </h2>
            <p className="text-sm leading-relaxed text-slate-600 max-w-2xl">
              Kinetix loads Google&apos;s MediaPipe Tasks Vision WebAssembly runtime directly inside your browser. Camera frames are analyzed transiently in memory and immediately discarded—never transmitted to any server, API, or storage bucket.
            </p>
            <p className="text-sm leading-relaxed text-slate-600 max-w-2xl">
              Because standard web browsers cannot move your operating system&apos;s global desktop pointer, the virtual cursor controls interactive buttons, draggable cards, context menus, and scrollable panels directly inside this application.
            </p>
            <div className="flex flex-wrap items-center gap-6 pt-2">
              <button
                type="button"
                onClick={() => onNavigate('playground')}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 transition-colors hover:border-sky-500 hover:text-sky-700 cursor-pointer"
              >
                Explore Playground
                <ArrowRight className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('settings')}
                className="text-sm font-medium text-slate-600 transition-colors hover:text-slate-900 cursor-pointer"
              >
                Adjust sensitivity
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
