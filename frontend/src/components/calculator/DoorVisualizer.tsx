import { useQuoteStore } from "../../app/store/quoteStore";
import { useMemo, useRef, useState } from "react";
import {
    renderDoorSvg,
    computeRso,
    formatArchitecturalInches,
    parseGlazingSpec,
} from "@sliding-doors/shared";
import { ColorPicker } from "./ColorModal";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";

export default function DoorVisualizer({ canEdit = true }: { canEdit?: boolean }) {
    const config = useQuoteStore();
    const cardRef = useRef<HTMLDivElement>(null);
    const [isExporting, setIsExporting] = useState(false);

    const rso = useMemo(() => computeRso(config), [
        config.activeSeries,
        config.isCustom,
        config.standardW,
        config.standardH,
        config.customW,
        config.customH,
        config.sideliteQuantity,
        config.sideliteSize,
        config.sideliteWidthInches,
        config.transomShape,
        config.transomHeightInches,
        config.transomSize,
        config.transomSpan,
    ]);
    const glazingSpec = useMemo(() => parseGlazingSpec(config.selectedGlazing), [config.selectedGlazing]);

    const activeW = rso.activeW;
    const activeH = rso.activeH;
    const sideliteWidthInches = rso.oneSideliteW;

    // Single-sourced architectural vector SVG renderer shared identically across Calculator, AI Chat, and PDFs
    const doorSvgMarkup = useMemo(
        () =>
            renderDoorSvg(config, {
                idPrefix: `calc-door-${config.activeOptionTabId.slice(0, 8)}`,
                showDimensions: true,
                maxHeight: 460,
            }),
        [
            config.activeOptionTabId,
            config.activeSeries,
            config.panels,
            config.operation,
            config.isCustom,
            config.standardW,
            config.standardH,
            config.customW,
            config.customH,
            config.exteriorColor,
            config.interiorColor,
            config.tuttonero,
            config.miniBlinds,
            config.selectedGlazing,
            config.grillStyle,
            config.grillCols,
            config.grillRows,
            config.transomSize,
            config.transomHeightInches,
            config.transomSpan,
            config.transomShape,
            config.transomPrivacy,
            config.transomSplit,
            config.transomLegHeight,
            config.transomLegMode,
            config.transomLegInches,
            config.sideliteQuantity,
            config.sidelitePosition,
            config.sideliteSize,
            config.sideliteWidthInches,
            config.sideliteGlass,
        ]
    );

    const exportImage = async () => {
        if (!cardRef.current) return;
        try {
            setIsExporting(true);

            const filter = (node: HTMLElement | Node) => {
                if (
                    node instanceof HTMLElement &&
                    node.classList?.contains("export-exclude")
                ) {
                    return false;
                }
                return true;
            };

            const { toPng } = await import("html-to-image");
            const dataUrl = await toPng(cardRef.current, {
                cacheBust: true,
                pixelRatio: 2,
                filter,
            });

            const link = document.createElement("a");
            link.download = `${config.activeSeries.toLowerCase()}-door-${config.panels}-panel.png`;
            link.href = dataUrl;
            link.click();
        } catch (err) {
            console.error("Failed to export image:", err);
        } finally {
            setIsExporting(false);
        }
    };

    const frameDepthLabel =
        config.frameDepth === 5.875
            ? "5 7/8"
            : config.frameDepth === 7.875
                ? "7 7/8"
                : String(config.frameDepth);

    const operationLabel =
        config.panels === "4"
            ? "Bi-Part"
            : config.operation.charAt(0).toUpperCase() + config.operation.slice(1);

    return (
        <div className="w-full flex flex-col items-stretch relative isolate">
            <div className="w-full max-w-[1050px] mx-auto relative group">
                {/* Export Button inside wrapper but outside capture target */}
                <Button
                    onClick={exportImage}
                    disabled={isExporting}
                    variant="outline"
                    className="export-exclude absolute top-2.5 right-2.5 sm:top-3.5 sm:right-4 z-10 opacity-90 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity bg-white/90 backdrop-blur-[2px] border-gray-200 text-gray-800 hover:bg-white hover:text-black shadow-sm rounded-full px-3 sm:px-4 h-7 sm:h-8 text-xs font-semibold"
                >
                    <Download className="w-3.5 h-3.5 mr-1.5" />
                    {isExporting ? "Exporting..." : "Export"}
                </Button>

                {/* Always-light Platinum Preview Card (preserves dark SVG dimension label contrast) */}
                <div
                    id="door-visualizer-card"
                    ref={cardRef}
                    className="w-full p-4 pt-12 pb-5 sm:p-6 sm:pt-14 sm:pb-7 md:p-8 md:pt-14 rounded-2xl sm:rounded-[28px] relative overflow-hidden flex flex-col gap-6"
                    style={{
                        background: "var(--platinum)",
                        boxShadow:
                            "0 20px 45px -18px rgb(0 0 0 / 0.28), inset 0 0 0 1px rgba(10, 9, 12, 0.08)",
                        border: "1px solid rgba(10,9,12,0.1)",
                    }}
                >
                    <div
                        className="absolute inset-0 rounded-2xl sm:rounded-[28px] pointer-events-none"
                        style={{ boxShadow: "inset 0 4px 0 rgba(236, 232, 232, 0.75)" }}
                    />

                    {/* Series Badge */}
                    <div className="absolute top-0 left-3 sm:left-1/2 sm:-translate-x-1/2 bg-gradient-to-r from-black via-black/85 to-black/75 px-4 sm:px-6 py-1.5 shadow-md shadow-black/35 rounded-b-xl text-white font-bold tracking-[0.16em] sm:tracking-[0.2em] text-[10px] sm:text-xs z-10 border border-t-0 border-black/60 flex items-center gap-2">
                        <span className="relative flex h-2 w-2">
                            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-cyan-300 opacity-75"></span>
                            <span className="relative inline-flex rounded-full h-2 w-2 bg-cyan-100"></span>
                        </span>
                        {config.activeSeries.toUpperCase()} SERIES
                    </div>

                    {/* Top: Shared Vector SVG Door Stage (directly on platinum surface, no extra white card) */}
                    <div
                        id="door-visual-capture"
                        className="w-full flex justify-center items-center min-h-[210px] sm:min-h-[300px] pt-2 relative z-10"
                    >
                        <div
                            id="pdf-door-only-node"
                            className="w-full flex items-center justify-center [&>svg]:w-full [&>svg]:max-w-full [&>svg]:h-auto"
                            dangerouslySetInnerHTML={{ __html: doorSvgMarkup }}
                        />
                    </div>

                    {/* Bottom: Specs & Finishes Cards */}
                    <div
                        id="pdf-exclude-specs"
                        className="grid grid-cols-1 md:grid-cols-12 gap-4 pt-5 border-t border-gray-300/75 w-full relative z-10 items-stretch"
                    >
                        {/* Door Specifications Card */}
                        <div className="md:col-span-8 flex flex-col bg-white/55 rounded-2xl border border-white/80 shadow-xs p-4 sm:p-5 gap-4">
                            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-300/60 pb-2.5">
                                <div className="text-xs font-bold text-gray-600 uppercase tracking-[0.14em]">
                                    Door Specs
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="bg-black text-white text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full">
                                        {config.isCustom ? "Custom Size" : "Standard Size"}
                                    </span>
                                    <span className="inline-flex items-center gap-1 bg-gray-800 text-white text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full">
                                        Outside View
                                    </span>
                                </div>
                            </div>

                            <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-3 text-sm font-mono">
                                <div>
                                    <div className="text-[10px] uppercase tracking-wider text-gray-500 font-semibold font-sans">
                                        Width
                                    </div>
                                    <div className="font-semibold text-gray-900 text-base leading-tight mt-0.5">
                                        {activeW} <span className="text-xs font-medium text-gray-500">in</span>
                                    </div>
                                </div>

                                <div>
                                    <div className="text-[10px] uppercase tracking-wider text-gray-500 font-semibold font-sans">
                                        Height
                                    </div>
                                    <div className="font-semibold text-gray-900 text-base leading-tight mt-0.5">
                                        {activeH} <span className="text-xs font-medium text-gray-500">in</span>
                                    </div>
                                </div>

                                <div>
                                    <div className="text-[10px] uppercase tracking-wider text-gray-500 font-semibold font-sans">
                                        Frame Depth
                                    </div>
                                    <div className="font-semibold text-gray-900 text-base leading-tight mt-0.5">
                                        {frameDepthLabel} <span className="text-xs font-medium text-gray-500">in</span>
                                    </div>
                                </div>

                                <div>
                                    <div className="text-[10px] uppercase tracking-wider text-gray-500 font-semibold font-sans">
                                        Operation
                                    </div>
                                    <div className="font-bold text-gray-900 text-sm leading-tight mt-0.5">
                                        {operationLabel}
                                    </div>
                                </div>

                                <div>
                                    <div className="text-[10px] uppercase tracking-wider text-gray-500 font-semibold font-sans">
                                        Door RSO
                                    </div>
                                    <div className="font-bold text-gray-900 text-xs leading-tight mt-1">
                                        {formatArchitecturalInches(rso.doorRsoW)} × {formatArchitecturalInches(rso.doorRsoH)}
                                    </div>
                                </div>

                                {rso.hasExtras && (
                                    <div>
                                        <div className="text-[10px] uppercase tracking-wider text-gray-500 font-semibold font-sans">
                                            Unit RSO
                                        </div>
                                        <div className="font-bold text-gray-900 text-xs leading-tight mt-1">
                                            {formatArchitecturalInches(rso.unitRsoW)} × {formatArchitecturalInches(rso.unitRsoH)}
                                        </div>
                                    </div>
                                )}

                                {rso.hasTransom && (
                                    <div>
                                        <div className="text-[10px] uppercase tracking-wider text-gray-500 font-semibold font-sans">
                                            Transom H
                                        </div>
                                        <div className="font-semibold text-gray-900 text-sm leading-tight mt-0.5">
                                            {formatArchitecturalInches(rso.transomH)}
                                            {config.sideliteQuantity > 0 && (
                                                <span className="text-[10px] font-medium text-gray-500 ml-1">
                                                    ({config.transomSpan === "full-unit" ? "Full" : "Door"})
                                                </span>
                                            )}
                                        </div>
                                    </div>
                                )}

                                {config.sideliteQuantity > 0 && (
                                    <div>
                                        <div className="text-[10px] uppercase tracking-wider text-gray-500 font-semibold font-sans">
                                            Sidelite W (x{config.sideliteQuantity})
                                        </div>
                                        <div className="font-semibold text-gray-900 text-sm leading-tight mt-0.5">
                                            {formatArchitecturalInches(sideliteWidthInches)}
                                            <span className="text-[10px] font-medium text-gray-500 ml-1">
                                                ({rso.sideliteBilledSqft} sq ft)
                                            </span>
                                        </div>
                                    </div>
                                )}

                                {config.miniBlinds !== "none" && (
                                    <div>
                                        <div className="text-[10px] uppercase tracking-wider text-gray-500 font-semibold font-sans">
                                            Mini Blinds
                                        </div>
                                        <div className="font-bold text-gray-900 text-sm capitalize leading-tight mt-0.5">
                                            {config.miniBlinds}
                                        </div>
                                    </div>
                                )}

                                {config.grillStyle !== "none" && (
                                    <div>
                                        <div className="text-[10px] uppercase tracking-wider text-gray-500 font-semibold font-sans">
                                            Grills
                                        </div>
                                        <div className="font-bold text-gray-900 text-sm capitalize leading-tight mt-0.5">
                                            {config.grillStyle === "sdl" ? "SDL" : config.grillStyle}{" "}
                                            ({config.grillCols}x{config.grillRows})
                                        </div>
                                    </div>
                                )}
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-300/60 pt-3 mt-auto">
                                <span className="text-[10px] uppercase tracking-wider text-gray-500 font-semibold">
                                    Glazing
                                </span>
                                <div className="flex flex-wrap gap-1.5">
                                    <span className="bg-black text-white text-[10px] font-semibold px-2.5 py-0.5 rounded-full whitespace-nowrap tracking-wide">
                                        {glazingSpec.glazingPackage}
                                    </span>
                                    <span className="bg-gray-800 text-white text-[10px] font-semibold px-2.5 py-0.5 rounded-full tracking-wide">
                                        {glazingSpec.glazingLowE}
                                    </span>
                                    <span className="bg-black text-white text-[10px] font-semibold px-2.5 py-0.5 rounded-full whitespace-nowrap tracking-wide">
                                        {glazingSpec.glassStrength}
                                    </span>
                                </div>
                            </div>
                        </div>

                        {/* Finishes Card */}
                        <div className="md:col-span-4 flex flex-col bg-white/55 rounded-2xl border border-white/80 shadow-xs p-4 sm:p-5 gap-4">
                            <div className="border-b border-gray-300/60 pb-2.5">
                                <div className="text-xs font-bold text-gray-600 uppercase tracking-[0.14em]">
                                    Finishes
                                </div>
                            </div>
                            <div className="flex-1 flex flex-row md:flex-col items-center justify-evenly gap-4 py-1">
                                <ColorPicker type="exterior" variant="swatch" disabled={!canEdit} />
                                <div className="w-px h-10 md:w-16 md:h-px bg-gray-300/80 shrink-0" />
                                <ColorPicker type="interior" variant="swatch" disabled={!canEdit} />
                            </div>
                        </div>
                    </div>

                    <p
                        id="pdf-exclude-footer"
                        className="text-[11px] text-center text-gray-500 italic opacity-70 uppercase tracking-widest font-semibold relative z-10"
                    >
                        Representation only. Not to scale.
                    </p>
                </div>
            </div>
        </div>
    );
}
