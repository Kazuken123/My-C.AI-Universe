'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import Link from 'next/link';
import { useAuth } from '@/context/auth-context';
import { api } from '@/lib/api';
import { UserPersona } from '@/types/persona';
import { PersonaCard } from '@/components/personas/persona-card';
import { PersonaForm } from '@/components/personas/persona-form';
import { DoubleBezel } from '@/components/ui/double-bezel';
import {
  Contact2,
  RefreshCw,
  UserCheck,
  AlertCircle,
  CheckCircle2,
  X,
} from 'lucide-react';

export default function PersonasPage() {
  const { isAuthenticated, loading: authLoading } = useAuth();
  const requestVersion = useRef(0);
  const [personas, setPersonas] = useState<UserPersona[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [updatingDefaultId, setUpdatingDefaultId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string; visible: boolean } | null>(null);

  const showToast = useCallback((message: string, type: 'success' | 'error' = 'success') => {
    setToast({ message, type, visible: true });
  }, []);

  const dismissToast = useCallback(() => {
    setToast(current => current && { ...current, visible: false });
  }, []);

  // Auto-dismiss toast after 4s
  useEffect(() => {
    if (!toast?.visible) return;
    const timer = setTimeout(dismissToast, 4000);
    return () => clearTimeout(timer);
  }, [toast, dismissToast]);

  const loadPersonas = useCallback(async (silent = false) => {
    const request = ++requestVersion.current;
    if (!silent) setLoading(true);
    setLoadError(false);
    try {
      const data = await api.getPersonas();
      if (request !== requestVersion.current) return;
      setPersonas(Array.isArray(data) ? data : []);
    } catch (err: unknown) {
      if (request !== requestVersion.current) return;
      setLoadError(true);
      const msg = err instanceof Error ? err.message : 'Failed to load personas';
      showToast(msg, 'error');
    } finally {
      if (request === requestVersion.current) setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    if (authLoading) return;
    if (isAuthenticated) {
      loadPersonas(false);
    } else {
      requestVersion.current++;
      setPersonas([]);
      setLoadError(false);
      setLoading(false);
    }
  }, [authLoading, isAuthenticated, loadPersonas]);

  const handleSetDefault = async (id: string) => {
    setUpdatingDefaultId(id);
    try {
      await api.setDefaultPersona(id);
      showToast('Active default persona updated.');
      await loadPersonas(true);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to update default persona';
      showToast(msg, 'error');
    } finally {
      setUpdatingDefaultId(null);
    }
  };

  const handleDelete = async (id: string) => {
    if (personas.length <= 1) {
      showToast('Cannot delete the last remaining persona of your account.', 'error');
      return;
    }

    setDeletingId(id);
    try {
      await api.deletePersona(id);
      showToast('Persona identity removed.');
      await loadPersonas(true);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to delete persona';
      showToast(msg, 'error');
    } finally {
      setDeletingId(null);
    }
  };

  const handleCreated = async (newPersona: UserPersona) => {
    showToast(`Saved identity "${newPersona.name}".`);
    await loadPersonas(true);
  };

  const activePersona = personas.find((p) => p.isDefault);

  return (
    <div className="content-container atlas-workspace flex flex-col gap-8">
      {/* Toast Notification Banner */}
      {toast && (
        <div
          role="status"
          hidden={!toast.visible}
          className="persona-notification fixed z-50 items-center gap-3 rounded-xl border border-border-hairline bg-core-elevated pl-4 pr-2 py-2 shadow-2xl backdrop-blur-xl"
        >
          {toast.type === 'success' ? (
            <CheckCircle2 className="h-5 w-5 text-emerald-400 shrink-0" />
          ) : (
            <AlertCircle className="h-5 w-5 text-red-400 shrink-0" />
          )}
          <span className="text-sm font-medium text-text-primary pr-2">
            {toast.message}
          </span>
          <button
            type="button"
            onClick={dismissToast}
            className="grid h-10 w-10 shrink-0 place-items-center text-text-muted hover:text-text-primary transition-colors cursor-pointer"
            aria-label="Close notification"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Hero Page Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-2 border-b border-border-hairline">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-accent/15 text-accent border border-accent/30">
              <Contact2 className="h-5 w-5" />
            </div>
            <h1 className="font-display text-2xl md:text-3xl font-extrabold tracking-tight text-text-primary">
              Your personas
            </h1>
          </div>
          <p className="text-sm text-text-secondary max-w-2xl leading-relaxed">
            Choose who you are in a scene. Your active persona gives characters your name and backstory.
          </p>
        </div>

        {/* Telemetry Actions */}
        <div className="flex items-center gap-3">
          <div className="hidden sm:flex items-center gap-2 rounded-full border border-border-hairline bg-core px-3 py-1 font-mono text-xs text-text-muted">
            <span className="h-2 w-2 rounded-full bg-emerald-400" />
            <span>{personas.length} personas</span>
          </div>

          <button
            type="button"
            onClick={() => loadPersonas(personas.length > 0)}
            disabled={loading || !isAuthenticated}
            className="icon-btn h-9 w-9 text-text-muted hover:text-text-primary cursor-pointer"
            title="Refresh Roster"
            aria-label="Refresh Roster"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin text-accent' : ''}`} />
          </button>
        </div>
      </div>

      {/* Guest Warning Banner if not authenticated */}
      {!authLoading && !isAuthenticated && (
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-200">
          <div className="flex items-center gap-3">
            <AlertCircle className="h-5 w-5 text-amber-400 shrink-0" />
            <div>
              <p className="font-semibold text-amber-300">You are browsing personas as a guest</p>
              <p className="text-amber-200/80">Sign in to save custom identities permanently and bind them to your account storylines.</p>
            </div>
          </div>
          <Link
            href="/auth?mode=signin&return=/personas"
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-400 px-3.5 py-1.5 font-semibold text-black hover:bg-amber-300 transition-colors shadow-sm shrink-0"
          >
            <UserCheck className="h-4 w-4" />
            <span>Sign In / Register</span>
          </Link>
        </div>
      )}

      {/* Two-Column Responsive Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left Column: Personas Stack Roster */}
        <div className="lg:col-span-7 space-y-4">
          <div className="flex items-center justify-between px-1">
            <h2 className="font-display text-base font-bold text-text-secondary tracking-tight">
              Persona collection
            </h2>
            {activePersona && (
              <span className="font-mono text-xs text-accent">
                Default: <strong className="text-text-primary">{activePersona.name}</strong>
              </span>
            )}
          </div>

          {loading && personas.length === 0 ? (
            <div className="space-y-4" role="status"><span className="atlas-sr-only">Loading personas</span>
              {[1, 2].map((i) => (
                <DoubleBezel key={i} coreClassName="p-6 space-y-3">
                  <div className="flex items-center gap-3">
                    <div className="h-12 w-12 rounded-xl bg-white/5 animate-pulse" />
                    <div className="space-y-2 flex-1">
                      <div className="h-4 w-1/3 bg-white/10 rounded animate-pulse" />
                      <div className="h-3 w-1/4 bg-white/5 rounded animate-pulse" />
                    </div>
                  </div>
                  <div className="h-16 w-full bg-white/5 rounded-lg animate-pulse" />
                </DoubleBezel>
              ))}
            </div>
          ) : loadError && personas.length === 0 ? (
            <div role="alert">
              <p>Your personas could not be loaded.</p>
              <button type="button" className="btn-secondary" onClick={() => loadPersonas()}>Try again</button>
            </div>
          ) : personas.length === 0 ? (
            <DoubleBezel coreClassName="p-10 text-center space-y-3">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-white/5 text-text-muted">
                <Contact2 className="h-6 w-6" />
              </div>
              <h3 className="font-display text-lg font-bold text-text-primary">
                No custom personas registered
              </h3>
              <p className="text-sm text-text-muted max-w-md mx-auto">
                Fill out the identity registration form to build your first roleplay persona and unlock customized dialogue.
              </p>
            </DoubleBezel>
          ) : (
            <div className="space-y-4">
              {personas.map((persona) => (
                <PersonaCard
                  key={persona.id}
                  persona={persona}
                  onSetDefault={handleSetDefault}
                  onDelete={handleDelete}
                  isUpdatingDefault={updatingDefaultId === persona.id}
                  isDeleting={deletingId === persona.id}
                  canDelete={personas.length > 1}
                />
              ))}
            </div>
          )}
        </div>

        {/* Right Column: Persona Registration Form */}
        <div className="lg:col-span-5 sticky top-6">
          <PersonaForm
            onCreated={handleCreated}
            existingPersonasCount={personas.length}
          />
        </div>
      </div>
    </div>
  );
}
