import { LibraryProvider } from "@/components/profile/library";

import Header from "@/components/layout/header";
import Footer from "@/components/layout/footer";

export default function MainLayout({
    children,
}: {
    children: React.ReactNode;
}) {
    return (
        <LibraryProvider>
            <Header />
            <main>{children}</main>
            <Footer />
        </LibraryProvider>
    );
}