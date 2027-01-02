'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import Link from 'next/link';
import { useAuth } from '@/context/auth-context';
import { api } from '@/lib/api';
import { UserPersona } from '@/types/persona';
import { PersonaCard } from '@/components/personas/persona-card';
import { PersonaForm } from '@/components/personas/persona-form';
import { DoubleBezel } from '@/components/ui/double-bezel';
import { WorkspaceHeader } from '@/components/ui/workspace-header';
import { StatusBanner } from '@/components/ui/status-banner';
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
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const showToast = useCallback((message: string, type: 'success' | 'error' = 'success') => {
    setToast({ message, type });
  }, []);

  // Successful feedback is temporary; errors remain available to act on.
  useEffect(() => {
    if (!toast || toast.type === 'error') return;
    const timer = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(timer);
  }, [toast]);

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
    <div className="content-container atlas-workspace space-y-8">
      <WorkspaceHeader
        title="Your personas"
        description="Choose who you are in a scene. Your active persona gives characters your name and backstory."
        actions={
          <>
            <span className="font-mono text-text-secondary text-[length:var(--atlas-type-meta)]">
              {personas.length} {personas.length === 1 ? 'persona' : 'personas'}
            </span>
            <button
              type="button"
              onClick={() => loadPersonas(personas.length > 0)}
              disabled={loading || !isAuthenticated}
              className="icon-btn"
              title="Refresh Roster"
              aria-label="Refresh Roster"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin text-accent' : ''}`} aria-hidden="true" />
            </button>
          </>
        }
      />

      {toast && (
        <StatusBanner
          variant={toast.type}
          unstyled
          className={`flex min-w-0 flex-wrap items-center gap-3 rounded-lg border bg-core-elevated p-3 text-text-primary ${toast.type === 'success' ? 'border-success/30' : 'border-danger/30'}`}
        >
          {toast.type === 'success' ? (
            <CheckCircle2 className="h-5 w-5 text-success shrink-0" aria-hidden="true" />
          ) : (
            <AlertCircle className="h-5 w-5 text-danger shrink-0" aria-hidden="true" />
          )}
          <span className="min-w-0 flex-1 break-words text-sm">{toast.message}</span>
          <button type="button" onClick={() => setToast(null)} className="icon-btn min-h-[44px] min-w-[44px]" aria-label="Close notification">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </StatusBanner>
      )}

      {/* Guest Warning Banner if not authenticated */}
      {!authLoading && !isAuthenticated && (
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 rounded-xl border border-warning/30 bg-core-elevated p-4 text-sm text-text-primary">
          <div className="flex items-center gap-3">
            <AlertCircle className="h-5 w-5 text-warning shrink-0" />
            <div>
              <p className="font-semibold text-warning">You are browsing personas as a guest</p>
              <p className="text-text-secondary">Sign in to save custom identities permanently and bind them to your account storylines.</p>
            </div>
          </div>
          <Link
            href="/auth?mode=signin&return=/personas"
            className="btn-island shrink-0"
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
