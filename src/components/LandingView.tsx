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
    <div className="pb-16">
      {/* Hero section */}
      <section className="relative overflow-hidden border-b border-slate-800/80">
        <div className="mx-auto grid max-w-7xl grid-cols-1 items-stretch lg:grid-cols-12">
          {/* Left editorial copy */}
          <div className="relative z-10 flex flex-col justify-center px-5 py-16 sm:px-6 lg:col-span-6 lg:py-24 lg:pr-10 lg:pl-8">
            <h1 className="font-display text-4xl font-semibold tracking-tight text-white sm:text-5xl lg:text-[3.5rem] lg:leading-[1.08] [text-wrap:balance]">
              Control the screen with your hands
            </h1>
            <p className="mt-5 max-w-xl text-base leading-relaxed text-slate-300">
              A browser-based virtual mouse controller and two-hand finger counter powered by real-time MediaPipe 21-landmark detection. Move, click, drag, and scroll inside the interactive workspace using only your webcam.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-4">
              <button
                type="button"
                onClick={() => onNavigate('dashboard')}
                className="inline-flex items-center gap-2 rounded-lg bg-cyan-400 px-5 py-3 text-sm font-semibold text-[#04101C] shadow-[0_0_32px_rgba(34,211,238,0.28)] transition-colors hover:bg-cyan-300 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Camera className="h-4 w-4" />
                Open Controller
              </button>
              <button
                type="button"
                onClick={() => onNavigate('gestures')}
                className="inline-flex items-center gap-1.5 py-2 text-sm font-medium text-slate-300 transition-colors hover:text-cyan-300 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Gesture guide
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-10 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-slate-800/80 pt-6 text-xs text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5 text-cyan-400" />
                100% local browser processing
              </span>
              <span aria-hidden="true" className="text-slate-600">·</span>
              <span>No video uploads</span>
              <span aria-hidden="true" className="text-slate-600">·</span>
              <span>Controls the in-app virtual cursor</span>
            </div>
          </div>

          {/* Right hero visual */}
          <div className="relative min-h-[300px] lg:col-span-6 lg:min-h-[540px] bg-[#040811]">
            {!heroError ? (
              <img
                src={HERO_IMAGE}
                alt="Human hand tracked with delicate cyan optical landmark wireframe lines against a dark navy backdrop"
                referrerPolicy="no-referrer"
                onError={() => setHeroError(true)}
                className="h-full w-full object-cover object-center"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-[#0B162C] via-[#070B14] to-[#041D2E] p-8 text-center">
                <p className="font-display text-lg text-cyan-200/80">
                  Real-time 21-landmark optical hand tracking
                </p>
              </div>
            )}
            <div
              className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#070B14] via-transparent to-transparent lg:w-1/3"
              aria-hidden="true"
            />
          </div>
        </div>
      </section>

      {/* Core Capabilities Strip */}
      <section className="mx-auto max-w-7xl px-5 pt-16 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 gap-8 md:grid-cols-3 border-b border-slate-800/80 pb-14">
          <div>
            <h2 className="font-display text-lg font-semibold text-white">
              01. Adaptive Pointer Engine
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-400">
              Your index fingertip maps smoothly from webcam space to viewport coordinates with velocity-adaptive filtering to eliminate jitter while staying responsive on fast sweeps.
            </p>
          </div>
          <div>
            <h2 className="font-display text-lg font-semibold text-white">
              02. Full Gesture Suite
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-400">
              Distinct postures for Left Click, Double Click, Right Click, Drag and Drop, and Vertical Scroll trigger real interactions across buttons, menus, cards, and scrollable feeds.
            </p>
          </div>
          <div>
            <h2 className="font-display text-lg font-semibold text-white">
              03. Simultaneous Two-Hand Counting
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-400">
              Detects left and right hands independently at up to 21 landmarks each, counting extended fingers per hand and outputting a live combined total from 0 to 10.
            </p>
          </div>
        </div>
      </section>

      {/* Optical Engine & Privacy Section */}
      <section className="mx-auto max-w-7xl px-5 pt-16 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 lg:items-center">
          <div className="lg:col-span-5 overflow-hidden rounded-2xl border border-slate-800/80 bg-[#0A101E]">
            {!sensorError ? (
              <img
                src={SENSOR_IMAGE}
                alt="Precision matte-black webcam glass lens with subtle cyan optical reflection"
                referrerPolicy="no-referrer"
                onError={() => setSensorError(true)}
                className="aspect-[4/3] w-full object-cover"
              />
            ) : (
              <div className="aspect-[4/3] w-full bg-gradient-to-br from-[#0D1A33] to-[#050A14]" />
            )}
          </div>

          <div className="lg:col-span-7 space-y-5">
            <h2 className="font-display text-2xl font-semibold tracking-tight text-white sm:text-3xl [text-wrap:balance]">
              Built for privacy and honest browser boundaries
            </h2>
            <p className="text-sm leading-relaxed text-slate-300 max-w-2xl">
              Kinetix loads Google&apos;s MediaPipe Tasks Vision WebAssembly runtime directly inside your browser. Camera frames are analyzed transiently in memory and immediately discarded—never transmitted to any server, API, or storage bucket.
            </p>
            <p className="text-sm leading-relaxed text-slate-400 max-w-2xl">
              Because standard web browsers cannot move your operating system&apos;s global desktop pointer, the virtual cursor controls interactive buttons, draggable cards, context menus, and scrollable panels directly inside this application.
            </p>
            <div className="flex flex-wrap items-center gap-6 pt-2">
              <button
                type="button"
                onClick={() => onNavigate('playground')}
                className="inline-flex items-center gap-2 rounded-lg border border-cyan-400/45 bg-cyan-500/10 px-4 py-2.5 text-sm font-medium text-cyan-200 transition-colors hover:bg-cyan-500/18 cursor-pointer"
              >
                Explore Playground
                <ArrowRight className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('settings')}
                className="text-sm font-medium text-slate-400 transition-colors hover:text-white cursor-pointer"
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
