import { SidebarProvider, SidebarTrigger, SidebarInset } from "@/components/ui/sidebar"
import { AppSidebar } from "./Sidebar"
import { Outlet } from "react-router-dom"
import { WORKSPACE_BRAND } from "@/constants/brand"
import { useRealtimeHub } from "@/hooks/useRealtimeHub"
import { InboxBellPopover } from "@/components/messaging/InboxBellPopover"

export default function SidebarLayout() {
    useRealtimeHub()

    return (
        <SidebarProvider>
            <AppSidebar />
            <SidebarInset className="bg-background text-foreground min-h-dvh min-w-0 w-full overflow-x-clip">
                <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border bg-background/85 backdrop-blur-md transition-[width,height] ease-linear group-has-[[data-collapsible=icon]]/sidebar-wrapper:h-12 sticky top-0 z-40 px-3 sm:px-4">
                    <div className="flex items-center gap-2 min-w-0">
                        <SidebarTrigger className="-ml-1 text-muted-foreground hover:text-foreground shrink-0" />
                        <span className="font-bold tracking-tight text-foreground truncate">{WORKSPACE_BRAND.name}</span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                        <InboxBellPopover />
                    </div>
                </header>
                <div className="flex flex-1 flex-col gap-4 p-3 sm:p-4 md:p-6 min-w-0 w-full">
                    <Outlet />
                </div>
            </SidebarInset>
        </SidebarProvider>
    )
}
