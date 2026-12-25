"use client";

import React, { createContext, useContext } from "react";
import { IconX } from "@tabler/icons-react";
import { AnimatePresence, motion, type HTMLMotionProps } from "motion/react";
import { cn } from "@/lib/utils";

interface SidebarContextProps {
  onClose: () => void;
  /** Undefined means open on desktop and closed on mobile. */
  open?: boolean;
}

const SidebarContext = createContext<SidebarContextProps | undefined>(
  undefined,
);

const useSidebar = () => {
  const context = useContext(SidebarContext);
  if (!context) {
    throw new Error("useSidebar must be used within a Sidebar");
  }
  return context;
};

export const Sidebar = ({
  children,
  onClose,
  open,
}: SidebarContextProps & { children: React.ReactNode }) => (
  <SidebarContext.Provider value={{ onClose, open }}>
    {children}
  </SidebarContext.Provider>
);

type SidebarBodyProps = HTMLMotionProps<"div"> & { children: React.ReactNode };

export const SidebarBody = (props: SidebarBodyProps) => (
  <>
    <DesktopSidebar {...props} />
    <MobileSidebar {...props} />
  </>
);

const DesktopSidebar = ({
  className,
  children,
  ...props
}: SidebarBodyProps) => {
  const { open = true } = useSidebar();
  return (
    <motion.div
      initial={false}
      animate={{
        width: open ? "16rem" : "0rem",
        opacity: open ? 1 : 0,
      }}
      transition={{ duration: 0.25, ease: "easeInOut" }}
      inert={!open}
      className={cn(
        "border-border bg-sidebar hidden h-full shrink-0 flex-col overflow-hidden border-r p-4 md:flex",
        className,
        !open && "border-r-0 p-0",
      )}
      {...props}
    >
      {children}
    </motion.div>
  );
};

const MobileSidebar = ({ className, children, ...props }: SidebarBodyProps) => {
  const { onClose, open = false } = useSidebar();
  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 md:hidden">
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 bg-black/60 backdrop-blur-xs"
          />
          {/* Mobile Drawer */}
          <motion.div
            initial={{ x: "-100%" }}
            animate={{ x: 0 }}
            exit={{ x: "-100%" }}
            transition={{ duration: 0.25, ease: "easeInOut" }}
            className={cn(
              "border-border bg-background fixed inset-y-0 left-0 z-50 flex w-72 flex-col justify-between border-r p-6 shadow-xl",
              className,
            )}
            {...props}
          >
            <button
              className="text-muted-foreground hover:bg-accent hover:text-foreground absolute top-4 right-4 z-50 cursor-pointer rounded-md p-1.5"
              onClick={onClose}
              aria-label="Close navigation menu"
            >
              <IconX className="size-5" />
            </button>
            {children}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
